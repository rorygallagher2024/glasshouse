/*
 * Freestanding ARM32 Thumb-2 Weston key filter plugin for webOS 11.
 *
 * Loaded dynamically by /usr/lib/weston/starfish-keyfilters.so via
 * com.webos.surfacemanager.keyFiltersCpp. Zero libc or external library
 * dependencies: uses direct Linux ARM EABI syscalls.
 *
 * Fail-open: any missing/invalid config, protected key code, socket connect
 * failure, short write, timeout, or non-accept ACK returns
 * KF_RESULT_NEXT_POLICY (2) so LG's own key filters handle the press.
 */
#include "config.h"

#define O_RDONLY      0
#define O_NOFOLLOW    0x8000  /* ARM32 Linux octal 0100000 (differs from x86) */
#define O_CLOEXEC     0x80000

#define AF_UNIX       1
#define SOCK_STREAM   1
#define SOCK_NONBLOCK 0x800
#define SOCK_CLOEXEC  0x80000
#define MSG_DONTWAIT  0x40
#define MSG_NOSIGNAL  0x4000
#define POLLIN        1

#define SYS_read    3
#define SYS_open    5
#define SYS_close   6
#define SYS_poll    168
#define SYS_socket  281
#define SYS_connect 283
#define SYS_sendto  290

struct pollfd_min {
  int32_t fd;
  int16_t events;
  int16_t revents;
};

struct sockaddr_un_min {
  uint16_t sun_family;
  char     sun_path[KF_SOCK_MAX];
};

static inline long sc3(long nr, long a0, long a1, long a2) {
  register long r0 __asm__("r0") = a0;
  register long r1 __asm__("r1") = a1;
  register long r2 __asm__("r2") = a2;
  register long r7 __asm__("r7") = nr;
  __asm__ volatile("svc #0"
                   : "+r"(r0)
                   : "r"(r1), "r"(r2), "r"(r7)
                   : "memory");
  return r0;
}

static inline long sc6(long nr, long a0, long a1, long a2, long a3, long a4, long a5) {
  register long r0 __asm__("r0") = a0;
  register long r1 __asm__("r1") = a1;
  register long r2 __asm__("r2") = a2;
  register long r3 __asm__("r3") = a3;
  register long r4 __asm__("r4") = a4;
  register long r5 __asm__("r5") = a5;
  register long r7 __asm__("r7") = nr;
  __asm__ volatile("svc #0"
                   : "+r"(r0)
                   : "r"(r1), "r"(r2), "r"(r3), "r"(r4), "r"(r5), "r"(r7)
                   : "memory");
  return r0;
}

__attribute__((visibility("default")))
void init(void *iface) {
  /* starfish-keyfilters.so logs an error when init is missing; nothing to do. */
  (void)iface;
}

__attribute__((visibility("default")))
int handleGlasshouseKeys(void *keyEvent) {
  if (!keyEvent) return KF_RESULT_NEXT_POLICY;

  const uint8_t *raw = (const uint8_t *)keyEvent;
  uint32_t code = *(const uint32_t *)(raw + 0x24);
  uint32_t ev = *(const uint32_t *)(raw + 0x28);

  if (kf_code_protected(code)) return KF_RESULT_NEXT_POLICY;

  long fd = sc3(SYS_open, (long)KF_CONFIG_PATH, O_RDONLY | O_NOFOLLOW | O_CLOEXEC, 0);
  if (fd < 0) return KF_RESULT_NEXT_POLICY;

  struct kf_config cfg;
  long n = sc3(SYS_read, fd, (long)&cfg, (long)sizeof(cfg));
  sc3(SYS_close, fd, 0, 0);
  if (n <= 0) return KF_RESULT_NEXT_POLICY;

  size_t sock_len = 0;
  if (!kf_config_valid(&cfg, (size_t)n, &sock_len)) return KF_RESULT_NEXT_POLICY;
  if (!kf_config_matches(&cfg, code)) return KF_RESULT_NEXT_POLICY;

  long sfd = sc3(SYS_socket, AF_UNIX, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
  if (sfd < 0) return KF_RESULT_NEXT_POLICY;

  struct sockaddr_un_min sa;
  sa.sun_family = AF_UNIX;
  size_t i;
  for (i = 0; i <= sock_len; i++) {
    sa.sun_path[i] = cfg.sock_path[i];
  }

  int result = KF_RESULT_NEXT_POLICY;
  long conn = sc3(SYS_connect, sfd, (long)&sa, (long)(2u + sock_len + 1u));
  if (conn == 0) {
    struct kf_event pkt;
    kf_build_event(&pkt, cfg.nonce, code, ev);
    long sent = sc6(SYS_sendto, sfd, (long)&pkt, (long)sizeof(pkt),
                    MSG_DONTWAIT | MSG_NOSIGNAL, 0, 0);
    if (sent == (long)sizeof(struct kf_event)) {
      struct pollfd_min pfd;
      pfd.fd = (int32_t)sfd;
      pfd.events = POLLIN;
      pfd.revents = 0;
      long pr = sc3(SYS_poll, (long)&pfd, 1, KF_ACK_TIMEOUT_MS);
      if (pr > 0 && (pfd.revents & POLLIN)) {
        uint8_t ack = 0;
        long rn = sc3(SYS_read, sfd, (long)&ack, 1);
        if (rn == 1 && ack == KF_ACK_ACCEPT) {
          result = KF_RESULT_ACCEPTED;
        }
      }
    }
  }
  sc3(SYS_close, sfd, 0, 0);

  return result;
}
