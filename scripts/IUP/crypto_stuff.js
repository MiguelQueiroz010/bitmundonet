/**
 * crypto_stuff.js
 * Equivalente JS de CryptoStuff.cs — otimizado com WebCrypto nativo (AES-256-CBC + PBKDF2-SHA1).
 *
 * Usa aceleração por hardware via crypto.subtle (AES-NI / ARMv8 Crypto) com chunks de 16 MB
 * e prefetch em double-buffer. Mantém node-forge apenas como fallback lazy caso crypto.subtle
 * não esteja disponível (ex.: contexto HTTP inseguro antigo).
 *
 * Totalmente compatível byte a byte com patches .RPT gerados pela versão anterior (forge) e C#.
 */

const SALT = new Uint8Array([0x00, 0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0xF1, 0xF0, 0xEE, 0x21, 0x22, 0x45]);
const ITERATIONS = 1000;
const KEY_SIZE = 32; // 256 bits
const IV_SIZE = 16;  // 128 bits
const CHUNK_SIZE = 16 * 1024 * 1024; // 16 MB (múltiplo exato de 16 bytes)

const _subtle = () => (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) || null;
const _keyCache = new Map();
const _EMPTY = new Uint8Array(0);

// ─── Fallback lazy para node-forge (só carrega se WebCrypto indisponível) ────

let _forgePromise = null;
async function getForge() {
    if (typeof window !== 'undefined' && window.forge) return window.forge;
    if (!_forgePromise) {
        _forgePromise = (async () => {
            await import('https://cdnjs.cloudflare.com/ajax/libs/forge/1.3.1/forge.min.js');
            if (typeof window !== 'undefined' && window.forge) return window.forge;
            throw new Error('Falha ao carregar node-forge. Adicione o script no HTML ou verifique a conexão.');
        })();
    }
    return _forgePromise;
}

function deriveKeyMaterialForge(forge, password) {
    let saltStr = '';
    for (let i = 0; i < SALT.length; i++) saltStr += String.fromCharCode(SALT[i]);
    const derived = forge.pkcs5.pbkdf2(password, saltStr, ITERATIONS, KEY_SIZE + IV_SIZE, forge.md.sha1.create());
    return {
        key: derived.substring(0, KEY_SIZE),
        iv: derived.substring(KEY_SIZE, KEY_SIZE + IV_SIZE),
    };
}

// ─── Derivação de chave WebCrypto (PBKDF2 SHA-1, cacheada por senha) ─────────

async function deriveKeyMaterialWeb(password) {
    let cached = _keyCache.get(password);
    if (cached) return cached;

    const subtle = _subtle();
    const pwBytes = new TextEncoder().encode(password);
    const baseKey = await subtle.importKey('raw', pwBytes, 'PBKDF2', false, ['deriveBits']);
    const bits = new Uint8Array(
        await subtle.deriveBits(
            { name: 'PBKDF2', salt: SALT, iterations: ITERATIONS, hash: 'SHA-1' },
            baseKey,
            (KEY_SIZE + IV_SIZE) * 8
        )
    );
    const keyBytes = bits.slice(0, KEY_SIZE);
    const iv = bits.slice(KEY_SIZE, KEY_SIZE + IV_SIZE);
    const aesKey = await subtle.importKey('raw', keyBytes, { name: 'AES-CBC' }, false, ['encrypt', 'decrypt']);

    cached = { aesKey, iv };
    _keyCache.set(password, cached);
    return cached;
}

// ─── Helpers CBC em streaming sem erro de padding PKCS#7 ─────────────────────

async function decryptChunkNoUnpad(subtle, aesKey, iv, chunk) {
    const lastCipherBlock = chunk.slice(chunk.length - 16);
    const padBlock = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv: lastCipherBlock }, aesKey, _EMPTY));
    const combined = new Uint8Array(chunk.length + 16);
    combined.set(chunk, 0);
    combined.set(padBlock, chunk.length);
    const plain = new Uint8Array(await subtle.decrypt({ name: 'AES-CBC', iv }, aesKey, combined));
    return { plain, nextIv: lastCipherBlock };
}

async function encryptChunkNoPad(subtle, aesKey, iv, chunk) {
    const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv }, aesKey, chunk));
    const out = ct.subarray(0, chunk.length);
    return { out, nextIv: out.slice(out.length - 16) };
}

// ─── Primitiva: bytes → bytes ─────────────────────────────────────────────────

export async function cryptBytes(password, inBytes, encrypt) {
    const input = inBytes instanceof Uint8Array ? inBytes : new Uint8Array(inBytes);
    const subtle = _subtle();
    if (subtle) {
        const { aesKey, iv } = await deriveKeyMaterialWeb(password);
        const buf = encrypt
            ? await subtle.encrypt({ name: 'AES-CBC', iv }, aesKey, input)
            : await subtle.decrypt({ name: 'AES-CBC', iv }, aesKey, input);
        return new Uint8Array(buf);
    }

    const forge = await getForge();
    const { key, iv } = deriveKeyMaterialForge(forge, password);
    const cipher = encrypt
        ? forge.cipher.createCipher('AES-CBC', key)
        : forge.cipher.createDecipher('AES-CBC', key);
    cipher.start({ iv });
    cipher.update(forge.util.createBuffer(input));
    cipher.finish();
    return stringToUint8(cipher.output.getBytes());
}

export async function encryptBytes(password, inBytes) {
    return cryptBytes(password, inBytes, true);
}

export async function decryptBytes(password, inBytes) {
    return cryptBytes(password, inBytes, false);
}

/**
 * Descriptografa apenas um prefixo alinhado a 16 bytes (ex.: leitura rápida do XML do .rpt)
 * sem exigir o bloco final de padding PKCS#7 quando isWholeFile === false.
 */
export async function decryptPrefixBytes(password, encBytes, isWholeFile = false) {
    const input = encBytes instanceof Uint8Array ? encBytes : new Uint8Array(encBytes);
    const alignedLen = input.length - (input.length % 16);
    if (alignedLen === 0) return new Uint8Array(0);
    const slice = alignedLen === input.length ? input : input.subarray(0, alignedLen);

    const subtle = _subtle();
    if (subtle) {
        const { aesKey, iv } = await deriveKeyMaterialWeb(password);
        if (isWholeFile) {
            return new Uint8Array(await subtle.decrypt({ name: 'AES-CBC', iv }, aesKey, slice));
        }
        const { plain } = await decryptChunkNoUnpad(subtle, aesKey, iv, slice);
        return plain;
    }

    const forge = await getForge();
    const { key, iv } = deriveKeyMaterialForge(forge, password);
    const decipher = forge.cipher.createDecipher('AES-CBC', key);
    decipher.start({ iv });
    decipher.update(forge.util.createBuffer(slice));
    if (isWholeFile) decipher.finish();
    return stringToUint8(decipher.output.getBytes());
}

// ─── Strings ──────────────────────────────────────────────────────────────────

export async function encryptString(password, plainText) {
    return cryptBytes(password, new TextEncoder().encode(plainText), true);
}

export async function decryptString(password, encryptedBytes) {
    const out = await cryptBytes(password, encryptedBytes, false);
    return new TextDecoder('utf-8').decode(out);
}

// ─── Arquivos pequenos (Blob → Blob, tudo em RAM) ─────────────────────────────

export async function encryptFile(password, file) {
    const inBytes = new Uint8Array(await file.arrayBuffer());
    const outBytes = await cryptBytes(password, inBytes, true);
    return new Blob([outBytes], { type: 'application/octet-stream' });
}

export async function decryptFile(password, file) {
    const inBytes = new Uint8Array(await file.arrayBuffer());
    const outBytes = await cryptBytes(password, inBytes, false);
    return new Blob([outBytes], { type: 'application/octet-stream' });
}

// ─── Streams em memória (eliminam arquivos temporários .bin no disco) ──────────

/**
 * Retorna um ReadableStream<Uint8Array> com o conteúdo descriptografado do arquivo .rpt.
 * Lê em chunks de 16 MB com prefetch em paralelo (double-buffer).
 */
export function createDecryptStream(password, file, onProgress) {
    const fileSize = file.size;
    return new ReadableStream({
        async start(controller) {
            try {
                if (fileSize === 0) {
                    if (onProgress) onProgress(1);
                    controller.close();
                    return;
                }
                if (fileSize % 16 !== 0) {
                    throw new Error('Arquivo criptografado inválido (tamanho não é múltiplo de 16 bytes).');
                }
                const subtle = _subtle();
                if (subtle) {
                    const { aesKey, iv } = await deriveKeyMaterialWeb(password);
                    let curIv = iv;
                    const readChunk = (off) => file.slice(off, Math.min(off + CHUNK_SIZE, fileSize)).arrayBuffer();
                    let nextP = readChunk(0);

                    for (let off = 0; off < fileSize; off += CHUNK_SIZE) {
                        const buf = await nextP;
                        const end = Math.min(off + CHUNK_SIZE, fileSize);
                        const isLast = end >= fileSize;
                        nextP = isLast ? null : readChunk(end);

                        const chunk = new Uint8Array(buf);
                        if (isLast) {
                            const plain = new Uint8Array(await subtle.decrypt({ name: 'AES-CBC', iv: curIv }, aesKey, chunk));
                            if (plain.length > 0) controller.enqueue(plain);
                        } else {
                            const res = await decryptChunkNoUnpad(subtle, aesKey, curIv, chunk);
                            curIv = res.nextIv;
                            if (res.plain.length > 0) controller.enqueue(res.plain);
                        }
                        if (onProgress) onProgress(end / fileSize);
                    }
                } else {
                    const forge = await getForge();
                    const { key, iv } = deriveKeyMaterialForge(forge, password);
                    const decipher = forge.cipher.createDecipher('AES-CBC', key);
                    decipher.start({ iv });
                    const fChunk = 4 * 1024 * 1024;
                    for (let off = 0; off < fileSize; off += fChunk) {
                        const end = Math.min(off + fChunk, fileSize);
                        const chunk = new Uint8Array(await file.slice(off, end).arrayBuffer());
                        decipher.update(forge.util.createBuffer(chunk));
                        if (end >= fileSize) decipher.finish();
                        const out = stringToUint8(decipher.output.getBytes());
                        if (out.length > 0) controller.enqueue(out);
                        if (onProgress) onProgress(end / fileSize);
                        await yieldToGC();
                    }
                }
                controller.close();
            } catch (err) {
                controller.error(err);
            }
        }
    });
}

/**
 * Cria um sink streaming ({ write(u8), close(), abort() }) que bufferiza em blocos de 16 MB,
 * criptografa com AES-256-CBC e grava diretamente no outHandle (sem rpt_plain.bin no disco).
 */
export async function createEncryptSink(password, outHandle, onProgress) {
    const subtle = _subtle();
    const writable = await outHandle.createWritable();
    let closed = false;

    if (subtle) {
        const { aesKey, iv } = await deriveKeyMaterialWeb(password);
        let curIv = iv;
        let carry = new Uint8Array(0);
        let bytesIn = 0;

        const flushFull = async (u8, isLast) => {
            if (isLast) {
                const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv: curIv }, aesKey, u8));
                if (ct.length > 0) await writable.write(ct);
            } else if (u8.length > 0) {
                const res = await encryptChunkNoPad(subtle, aesKey, curIv, u8);
                curIv = res.nextIv;
                await writable.write(res.out);
            }
        };

        return {
            async write(data) {
                if (closed) throw new Error('EncryptSink já fechado.');
                const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
                if (u8.length === 0) return;
                bytesIn += u8.length;

                let src = u8;
                if (carry.length > 0) {
                    const need = CHUNK_SIZE - carry.length;
                    if (src.length < need) {
                        const nb = new Uint8Array(carry.length + src.length);
                        nb.set(carry, 0);
                        nb.set(src, carry.length);
                        carry = nb;
                        return;
                    }
                    const full = new Uint8Array(CHUNK_SIZE);
                    full.set(carry, 0);
                    full.set(src.subarray(0, need), carry.length);
                    carry = _EMPTY;
                    await flushFull(full, false);
                    src = src.subarray(need);
                }

                let off = 0;
                while (src.length - off >= CHUNK_SIZE) {
                    await flushFull(src.subarray(off, off + CHUNK_SIZE), false);
                    off += CHUNK_SIZE;
                }
                if (off < src.length) {
                    carry = src.slice(off);
                }
                if (onProgress) onProgress(bytesIn);
            },
            async close() {
                if (closed) return;
                closed = true;
                try {
                    await flushFull(carry, true);
                    carry = _EMPTY;
                    await writable.close();
                } catch (e) {
                    try { await writable.abort(); } catch (_) {}
                    throw e;
                }
            },
            async abort() {
                if (closed) return;
                closed = true;
                carry = _EMPTY;
                try { await writable.abort(); } catch (_) {}
            },
        };
    }

    // Fallback node-forge
    const forge = await getForge();
    const { key, iv } = deriveKeyMaterialForge(forge, password);
    const cipher = forge.cipher.createCipher('AES-CBC', key);
    cipher.start({ iv });
    let bytesIn = 0;

    return {
        async write(data) {
            if (closed) throw new Error('EncryptSink já fechado.');
            const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
            if (u8.length === 0) return;
            bytesIn += u8.length;
            cipher.update(forge.util.createBuffer(u8));
            const out = stringToUint8(cipher.output.getBytes());
            if (out.length > 0) await writable.write(out);
            if (onProgress) onProgress(bytesIn);
            await yieldToGC();
        },
        async close() {
            if (closed) return;
            closed = true;
            try {
                cipher.finish();
                const out = stringToUint8(cipher.output.getBytes());
                if (out.length > 0) await writable.write(out);
                await writable.close();
            } catch (e) {
                try { await writable.abort(); } catch (_) {}
                throw e;
            }
        },
        async abort() {
            if (closed) return;
            closed = true;
            try { await writable.abort(); } catch (_) {}
        },
    };
}

// ─── Arquivos grandes → handle (APIs clássicas mantidas compatíveis) ─────────

export async function encryptFileToHandle(password, file, outHandle, onProgress) {
    const fileSize = file.size;
    const sink = await createEncryptSink(password, outHandle);
    try {
        if (fileSize === 0) {
            if (onProgress) onProgress(1);
        } else {
            const readChunk = (off) => file.slice(off, Math.min(off + CHUNK_SIZE, fileSize)).arrayBuffer();
            let nextP = readChunk(0);
            for (let off = 0; off < fileSize; off += CHUNK_SIZE) {
                const buf = await nextP;
                const end = Math.min(off + CHUNK_SIZE, fileSize);
                nextP = end < fileSize ? readChunk(end) : null;
                await sink.write(new Uint8Array(buf));
                if (onProgress) onProgress(end / fileSize);
            }
        }
        await sink.close();
    } catch (e) {
        await sink.abort();
        throw e;
    }
}

export async function decryptFileToHandle(password, file, outHandle, onProgress) {
    let writable = null;
    try {
        writable = await outHandle.createWritable();
        const reader = createDecryptStream(password, file, onProgress).getReader();
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            if (value && value.length > 0) await writable.write(value);
        }
        await writable.close();
        writable = null;
    } finally {
        if (writable) {
            try { await writable.abort(); } catch (_) {}
        }
    }
}

// ─── Utilitários ──────────────────────────────────────────────────────────────

export function toHex(bytes, addSpaces = false) {
    return Array.from(bytes)
        .map(b => b.toString(16).padStart(2, '0'))
        .join(addSpaces ? ' ' : '');
}

export function fromHex(hexString) {
    hexString = hexString.replace(/\s+/g, '');
    const result = new Uint8Array(hexString.length / 2);
    for (let i = 0; i < hexString.length; i += 2) {
        result[i / 2] = parseInt(hexString.substring(i, i + 2), 16);
    }
    return result;
}

function stringToUint8(str) {
    const buf = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) buf[i] = str.charCodeAt(i);
    return buf;
}

function yieldToGC() {
    return new Promise(r => setTimeout(r, 0));
}
