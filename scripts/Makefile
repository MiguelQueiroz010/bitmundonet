# Compila os executáveis PS2 de segurança/créditos (precisa do PS2SDK: export PS2SDK=/usr/local/ps2dev/ps2sdk)
EE_BIN = raiden_wrapper.elf
EE_OBJS = credits_wrapper.o
EE_LIBS = -lcdvd -lpad -ldebug -lgraph -ldma -lpacket -lkernel -lc
EE_CFLAGS += -O2 -std=gnu99 -fno-pic

GUARD_BIN = raiden_guard.elf
GUARD_OBJS = mips_guard.o
GUARD_LDFLAGS = -Wl,-Ttext=0x01D00000 -Wl,-e,_raiden_guard_entry

all: $(EE_BIN)

guard: $(GUARD_BIN)

$(GUARD_BIN): $(GUARD_OBJS)
	$(EE_CC) -T$(PS2SDK)/ee/startup/linkfile $(EE_CFLAGS) $(GUARD_LDFLAGS) -o $@ $(GUARD_OBJS) $(EE_LDFLAGS) $(EE_LIBS)
	$(EE_STRIP) --strip-debug $@

clean:
	rm -f $(EE_BIN) $(EE_OBJS) $(GUARD_BIN) $(GUARD_OBJS)

include $(PS2SDK)/Defs.make
include $(PS2SDK)/samples/Makefile.pref
include $(PS2SDK)/samples/Makefile.eeglobal
