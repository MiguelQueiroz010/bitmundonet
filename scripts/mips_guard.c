/*
 * mips_guard.c — trava MIPS R5900 de verificação de setor injetada DIRETO no ELF do jogo (PS2).
 *
 * Diferente do raiden_wrapper.elf (que precisa de um RAIDEN.ELF separado e alterar BOOT2),
 * o raiden_guard.elf é compilado em memória alta (0x01D00000) e anexado como um segmento
 * PT_LOAD extra dentro do próprio executável do jogo (SLUS/SLES/SLPM) pelo Raiden Patcher.
 *
 * Fluxo (modo e_entry, padrão):
 *   _raiden_guard_entry salva $a0 (argc) e $a1 (argv) -> _start (crt0 do PS2SDK) -> main()
 *   -> SifInitRpc -> sceCdInit -> sceCdMmode
 *   -> verifica até 8 setores/faixas/arquivos em RAIDENSEC1 via sceCdRead + SHA-256
 *   -> FALHOU? mostra imagem RGBA32 (RAIDENMFL1) ou texto (RAIDENFAIL) e TRAVA em loop infinito
 *   -> PASSOU? mostra créditos (RAIDENCRDT) / logo (RAIDENMOK1) opcionais
 *   -> EndTimer() -> SifExitRpc() -> FlushCache(0/2) -> restaura $a0/$a1 -> jr orig_entry
 *
 * Compilar: make -C scripts guard   (ou via GitHub Actions .github/workflows/build-ps2-guard.yml)
 */
#include <kernel.h>
#include <sifrpc.h>
#include <loadfile.h>
#include <libcdvd.h>
#include <libpad.h>
#include <debug.h>
#include <string.h>
#include <stdint.h>

#include <dma.h>
#include <graph.h>
#include <gs_psm.h>
#include <gs_gp.h>
#include <gif_tags.h>
#include <packet.h>

#define USED __attribute__((used, aligned(16)))
#define MAX_SECTORS 8
#define SECTOR 2048
#define MEDIA_IMAGE 1

typedef struct __attribute__((packed)) {
    char tag[10];
    uint32_t orig_entry;
    uint32_t hook_vaddr;
    uint32_t orig_insn;
    uint8_t flags;   /* bit0 = hook via jal em hook_vaddr (0 = hook em e_entry) */
    uint8_t rsv[3];
} grd_t;

typedef struct __attribute__((packed)) {
    uint32_t lba;
    uint32_t size;
    uint8_t sha[32];
} sec_ent_t;

typedef struct __attribute__((packed)) {
    char tag[10];
    uint16_t count;
    uint16_t rsv;
    sec_ent_t e[MAX_SECTORS];
} sec_tbl_t;

typedef struct __attribute__((packed)) {
    char tag[10];
    uint8_t len;
    char text[255];
} text_t;

typedef struct __attribute__((packed)) {
    char tag[10];
    uint8_t type;
    uint32_t lba;
    uint32_t size;
    uint16_t w;
    uint16_t h;
    uint16_t dur;
    uint8_t rsv;
} media_t;

typedef struct __attribute__((packed)) {
    char tag[10];
    uint8_t caps; /* bit0 = filme .PSS (desabilitado) */
} caps_t;

volatile grd_t     g_grd     USED = { "RAIDENGRD1" };
volatile sec_tbl_t g_sec     USED = { "RAIDENSEC1" };
volatile text_t    g_cred    USED = { "RAIDENCRDT" };
volatile text_t    g_fail    USED = { "RAIDENFAIL" };
volatile media_t   g_mediaOk USED = { "RAIDENMOK1" };
volatile media_t   g_mediaFl USED = { "RAIDENMFL1" };
volatile caps_t    g_caps    USED = { "RAIDENGCP1", 0 };

static volatile uint32_t s_saved_a0 __attribute__((aligned(8))) = 0;
static volatile uint32_t s_saved_a1 __attribute__((aligned(8))) = 0;

/* Salva argc/argv antes de entrar no crt0 do PS2SDK (_start) */
extern void _start(void);
__asm__(
    ".section .text.guard_entry, \"ax\"\n"
    ".globl _raiden_guard_entry\n"
    ".set noreorder\n"
    "_raiden_guard_entry:\n"
    "  la   $t0, s_saved_a0\n"
    "  sw   $a0, 0($t0)\n"
    "  la   $t0, s_saved_a1\n"
    "  sw   $a1, 0($t0)\n"
    "  j    _start\n"
    "  nop\n"
    ".set reorder\n"
    ".previous\n"
);

static uint8_t sbuf[32 * SECTOR] __attribute__((aligned(64)));

/* ---------------- SHA-256 ---------------- */
typedef struct { uint32_t h[8]; uint8_t buf[64]; uint32_t n; uint64_t total; } sha_t;
static const uint32_t K[64] = {
 0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
 0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
 0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
 0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2 };
#define ROR(x,n) (((x) >> (n)) | ((x) << (32 - (n))))
static void sha_block(sha_t *s, const uint8_t *p) {
    uint32_t w[64], a, b, c, d, e, f, g, h, t1, t2; int i;
    for (i = 0; i < 16; i++) w[i] = (uint32_t)p[4*i] << 24 | (uint32_t)p[4*i+1] << 16 | (uint32_t)p[4*i+2] << 8 | p[4*i+3];
    for (; i < 64; i++) { uint32_t s0 = ROR(w[i-15],7) ^ ROR(w[i-15],18) ^ (w[i-15] >> 3), s1 = ROR(w[i-2],17) ^ ROR(w[i-2],19) ^ (w[i-2] >> 10); w[i] = w[i-16] + s0 + w[i-7] + s1; }
    a=s->h[0]; b=s->h[1]; c=s->h[2]; d=s->h[3]; e=s->h[4]; f=s->h[5]; g=s->h[6]; h=s->h[7];
    for (i = 0; i < 64; i++) {
        t1 = h + (ROR(e,6) ^ ROR(e,11) ^ ROR(e,25)) + ((e & f) ^ (~e & g)) + K[i] + w[i];
        t2 = (ROR(a,2) ^ ROR(a,13) ^ ROR(a,22)) + ((a & b) ^ (a & c) ^ (b & c));
        h=g; g=f; f=e; e=d+t1; d=c; c=b; b=a; a=t1+t2;
    }
    s->h[0]+=a; s->h[1]+=b; s->h[2]+=c; s->h[3]+=d; s->h[4]+=e; s->h[5]+=f; s->h[6]+=g; s->h[7]+=h;
}
static void sha_init(sha_t *s) {
    static const uint32_t iv[8] = {0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19};
    memcpy(s->h, iv, sizeof iv); s->n = 0; s->total = 0;
}
static void sha_update(sha_t *s, const uint8_t *d, uint32_t len) {
    s->total += len;
    while (len) { uint32_t k = 64 - s->n; if (k > len) k = len; memcpy(s->buf + s->n, d, k); s->n += k; d += k; len -= k; if (s->n == 64) { sha_block(s, s->buf); s->n = 0; } }
}
static void sha_final(sha_t *s, uint8_t out[32]) {
    uint64_t bits = s->total * 8; uint8_t pad = 0x80, L[8]; int i;
    sha_update(s, &pad, 1); pad = 0; while (s->n != 56) sha_update(s, &pad, 1);
    for (i = 0; i < 8; i++) L[i] = (uint8_t)(bits >> (56 - 8*i));
    sha_update(s, L, 8);
    for (i = 0; i < 8; i++) { out[4*i] = s->h[i] >> 24; out[4*i+1] = s->h[i] >> 16; out[4*i+2] = s->h[i] >> 8; out[4*i+3] = s->h[i]; }
}

/* ---------------- CDVD ---------------- */
static int read_sectors(uint32_t lba, uint32_t count, void *dst) {
    int tries;
    for (tries = 0; tries < 5; tries++) {
        sceCdRMode mode;
        mode.trycount = 16;
        mode.spindlctrl = SCECdSpinNom;
        mode.datapattern = SCECdSecS2048;
        mode.pad = 0;
        if (sceCdRead(lba, count, dst, &mode)) {
            sceCdSync(0);
            if (sceCdGetError() == SCECdErNO) return 1;
        }
        sceCdStop();
        sceCdSync(0);
    }
    return 0;
}

static int hash_range(uint32_t lba, uint32_t size, uint8_t sha_out[32]) {
    sha_t s;
    uint32_t done = 0;
    sha_init(&s);
    while (done < size) {
        uint32_t left = size - done;
        uint32_t secs = (left + SECTOR - 1) / SECTOR;
        if (secs > 32) secs = 32;
        if (!read_sectors(lba + done / SECTOR, secs, sbuf)) return 0;
        uint32_t take = secs * SECTOR;
        if (take > left) take = left;
        sha_update(&s, sbuf, take);
        done += take;
    }
    sha_final(&s, sha_out);
    return 1;
}

static int verify_sectors(void) {
    uint8_t h[32];
    uint32_t i, n = g_sec.count;
    if (n > MAX_SECTORS) return 0;
    for (i = 0; i < n; i++) {
        uint32_t lba = g_sec.e[i].lba;
        uint32_t sz = g_sec.e[i].size;
        if (sz == 0) return 0;
        if (!hash_range(lba, sz, h)) return 0;
        if (memcmp(h, (const void *)g_sec.e[i].sha, 32) != 0) return 0;
    }
    return 1;
}

/* ---------------- tempo / pad ---------------- */
static void busy_wait(uint32_t units) {
    volatile uint32_t i;
    while (units--) for (i = 0; i < 300000; i++) ;
}

static char padbuf[256] __attribute__((aligned(64)));
static int pad_ready;
static void pad_setup(void) {
    SifLoadModule("rom0:SIO2MAN", 0, NULL);
    SifLoadModule("rom0:PADMAN", 0, NULL);
    if (padInit(0) == 1 && padPortOpen(0, 0, padbuf) == 1) pad_ready = 1;
}
static int pad_pressed(void) {
    struct padButtonStatus b;
    if (!pad_ready || padGetState(0, 0) != PAD_STATE_STABLE) return 0;
    if (padRead(0, 0, &b) == 0) return 0;
    return ((uint16_t)~b.btns) & (PAD_START | PAD_CROSS | PAD_CIRCLE);
}
static void wait_or_button(uint32_t tenths) {
    uint32_t t = 0;
    for (;;) {
        if (pad_pressed()) return;
        busy_wait(8);
        t++;
        if (tenths && t >= tenths) return;
    }
}

/* ---------------- GS: imagem RGBA32 crua ---------------- */
static qword_t gifbuf[8] __attribute__((aligned(64)));
static void gif_send(void *p, int qwc) {
    SyncDCache(p, (uint8_t *)p + qwc * 16);
    dma_channel_send_normal(DMA_CHANNEL_GIF, p, qwc, 0, 0);
    dma_wait_fast();
}
static int show_media_image(const volatile media_t *m) {
    uint32_t w = m->w, h = m->h, bytes = w * h * 4, done = 0;
    if (!w || !h || w > 640 || h > 448 || m->size < bytes) return 0;
    dma_channel_initialize(DMA_CHANNEL_GIF, NULL, 0);
    dma_channel_fast_waits(DMA_CHANNEL_GIF);
    graph_initialize(0, 640, 448, GS_PSM_32, 0, 0);

    qword_t *q = gifbuf;
    q->dw[0] = GIF_SET_TAG(4, 1, 0, 0, GIF_FLG_PACKED, 1); q->dw[1] = GIF_REG_AD; q++;
    q->dw[0] = GS_SET_BITBLTBUF(0, 0, 0, 0, 10, GS_PSM_32); q->dw[1] = GS_REG_BITBLTBUF; q++;
    q->dw[0] = GS_SET_TRXPOS(0, 0, (640 - w) / 2, (448 - h) / 2, 0); q->dw[1] = GS_REG_TRXPOS; q++;
    q->dw[0] = GS_SET_TRXREG(w, h); q->dw[1] = GS_REG_TRXREG; q++;
    q->dw[0] = GS_SET_TRXDIR(0); q->dw[1] = GS_REG_TRXDIR; q++;
    gif_send(gifbuf, 5);

    while (done < bytes) {
        uint32_t left = bytes - done, secs = (left + SECTOR - 1) / SECTOR;
        if (secs > 16) secs = 16;
        if (!read_sectors(m->lba + done / SECTOR, secs, sbuf)) return 0;
        uint32_t take = secs * SECTOR;
        if (take > left) take = left;
        uint32_t qw = take / 16;
        gifbuf[0].dw[0] = GIF_SET_TAG(qw, 0, 0, 0, GIF_FLG_IMAGE, 0);
        gifbuf[0].dw[1] = 0;
        gif_send(gifbuf, 1);
        gif_send(sbuf, qw);
        done += take;
    }
    graph_enable_output();
    return 1;
}

static void screen_text(const char *title, const char *body) {
    init_scr();
    scr_clear();
    scr_printf("\n\n  %s\n\n  %s\n", title, body);
}

static void fail_lock(void) {
    if (g_mediaFl.type == MEDIA_IMAGE && show_media_image(&g_mediaFl)) {
        for (;;) busy_wait(100);
    }
    char msg[256];
    uint32_t n = g_fail.len;
    if (n == 0) {
        strcpy(msg, "Esta ISO foi modificada ou nao e a copia original autorizada.");
    } else {
        memcpy(msg, (const void *)g_fail.text, n);
        msg[n] = 0;
    }
    screen_text("RAIDEN - AVISO DE INTEGRIDADE", msg);
    for (;;) busy_wait(100);
}

extern int raiden_end_timer(void) __asm__("EndTimer");

int main(void) {
    SifInitRpc(0);
    sceCdInit(SCECdINIT);
    sceCdMmode(sceCdGetDiskType() >= SCECdPS2DVD ? SCECdMmodeDvd : SCECdMmodeCd);

    if (!verify_sectors()) fail_lock();

    if (g_cred.len || g_mediaOk.type == MEDIA_IMAGE) {
        pad_setup();
        if (g_cred.len) {
            char t[256];
            memcpy(t, (const void *)g_cred.text, g_cred.len);
            t[g_cred.len] = 0;
            screen_text("CREDITOS", t);
            wait_or_button(40);
        }
        if (g_mediaOk.type == MEDIA_IMAGE && show_media_image(&g_mediaOk)) {
            wait_or_button(g_mediaOk.dur * 10);
        }
    }

    if (g_grd.orig_entry == 0) fail_lock();

    /* Os segmentos do jogo já estão carregados pela BIOS — basta desligar timer/RPC,
       limpar cache, restaurar $a0/$a1 e saltar diretamente para orig_entry! */
    raiden_end_timer();
    SifExitRpc();

    register uint32_t entry __asm__("$16") = g_grd.orig_entry;
    register uint32_t a0    __asm__("$17") = s_saved_a0;
    register uint32_t a1    __asm__("$18") = s_saved_a1;
    __asm__ volatile(
        "li   $3, 0x64\n"
        "li   $4, 0\n"
        "syscall\n"
        "li   $3, 0x64\n"
        "li   $4, 2\n"
        "syscall\n"
        "move $4, $17\n"
        "move $5, $18\n"
        "jr   $16\n"
        "nop\n"
        :
        : "r"(entry), "r"(a0), "r"(a1)
        : "$2", "$3", "$4", "$5", "memory"
    );
    for (;;) ;
    return 0;
}
