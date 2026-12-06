/*
 * homerelay: takes the Magic Remote's Home button before LG's compositor sees
 * it, on TVs with no remote key filters (webOS 2 and 3).
 *
 * The Magic Remote shows up as two input devices with the same capabilities,
 * "LGE M-RCU - Builtin [0]", which the remote's events arrive on, and
 * "LGE M-RCU - Builtin [1]" beside it. This holds [0] exclusively (EVIOCGRAB)
 * and writes every event except Home into [1], where the compositor reads
 * them as before. Home is reported on stdout instead.
 *
 * Adapted from the relay of Home Helper (MIT, see LICENSE-HomeHelper), which
 * a 60UJ6519-ZA on webOS 3.9.3 ran with Glasshouse (#1222).
 *
 * stdin, one byte each: P keeps it running (with none for 2 s it lets go),
 * Q stops it.
 * stdout, one line each: DEVICE <path> <name>, READY, HOME 1, HOME 0,
 * RELEASED (three quick Home taps), FAIL <why>, EXIT <code>.
 *
 * Whatever way it ends, the kernel drops the grab when the process exits, so
 * the remote goes back to LG.
 */
#define _GNU_SOURCE
#include "filter.h"
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>
#include <sys/file.h>
#include <sys/ioctl.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

#define GRAB _IOW('E', 0x90, int)
#define NAME(len) _IOC(_IOC_READ, 'E', 0x06, len)
#define BITS(ev, len) _IOC(_IOC_READ, 'E', 0x20 + (ev), len)
#define KEYSTATE(len) _IOC(_IOC_READ, 'E', 0x18, len)
#define ABSINFO(axis) _IOR('E', 0x40 + (axis), int[6])

#define SOURCE "LGE M-RCU - Builtin [0]"
#define SIBLING "LGE M-RCU - Builtin [1]"
#define LOCK_PATH "/tmp/glasshouse-homerelay.lock"
#define KEEPALIVE_MS 2000

enum exit_code {
  OK = 0,
  NO_SIBLING = 10,
  NO_SOURCE = 11,
  MISMATCH = 12,
  KEYS_HELD = 14,
  GRAB_FAILED = 17,
  RUNNING = 18,
  KEEPALIVE = 20,
  POLL_FAILED = 23,
  STDIN_CLOSED = 24,
  SOURCE_GONE = 25,
  READ_FAILED = 26,
  RELEASED = 27,
  WRITE_FAILED = 28,
  EVENTS_LOST = 29,
  STDOUT_FAILED = 30,
  CLEANUP_FAILED = 31
};

static volatile sig_atomic_t stopping;
static int output_failed;

static void on_signal(int n) { (void)n; stopping = 1; }

static uint64_t now_ms(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return (uint64_t)t.tv_sec * 1000 + t.tv_nsec / 1000000;
}

/* A stalled reader must never keep the remote grabbed by blocking a write. */
static int prepare_output(void) {
  struct stat st;
  if (fstat(1, &st) < 0) return -1;
  if (S_ISFIFO(st.st_mode) || S_ISSOCK(st.st_mode)) {
    int flags = fcntl(1, F_GETFL);
    if (flags < 0 || fcntl(1, F_SETFL, flags | O_NONBLOCK) < 0) return -1;
  }
  return 0;
}

static int report(const char *format, ...) {
  char line[256];
  va_list args;
  va_start(args, format);
  int n = vsnprintf(line, sizeof line, format, args);
  va_end(args);
  if (output_failed || n < 0 || n >= (int)sizeof line || write(1, line, n) != n) {
    output_failed = 1;
    return -1;
  }
  return 0;
}

/* Event numbers change between boots, so the devices are found by name. */
static int find_device(const char *wanted, int flags) {
  for (int i = 0; i < 32; i++) {
    char path[32], name[256] = {0};
    snprintf(path, sizeof path, "/dev/input/event%d", i);
    int fd = open(path, flags | O_NONBLOCK | O_CLOEXEC);
    if (fd < 0) continue;
    if (ioctl(fd, NAME(sizeof name - 1), name) >= 0 && !strcmp(name, wanted)) {
      report("DEVICE %s %s\n", path, name);
      return fd;
    }
    close(fd);
  }
  return -1;
}

/* Events written into the sibling must mean the same there. */
static int same_capabilities(int a, int b) {
  unsigned char x[256], y[256];
  for (int type = 0; type < 4; type++) {
    memset(x, 0, sizeof x);
    memset(y, 0, sizeof y);
    if (ioctl(a, BITS(type, sizeof x), x) < 0 || ioctl(b, BITS(type, sizeof y), y) < 0) return 0;
    if (memcmp(x, y, sizeof x)) return 0;
  }
  for (int axis = 0; axis < 2; axis++) {
    int p[6], q[6];
    if (ioctl(a, ABSINFO(axis), p) < 0 || ioctl(b, ABSINFO(axis), q) < 0) return 0;
    if (memcmp(p + 1, q + 1, 5 * sizeof(int))) return 0;  /* all but the value */
  }
  return 1;
}

static int any_key_down(int fd) {
  unsigned char keys[256] = {0};
  if (ioctl(fd, KEYSTATE(sizeof keys), keys) < 0) return -1;
  for (unsigned i = 0; i < sizeof keys; i++)
    if (keys[i]) return 1;
  return 0;
}

/* Lift every key still down in the sibling, so none is left pressed. */
static int release_keys(int out) {
  unsigned char keys[256] = {0};
  if (ioctl(out, KEYSTATE(sizeof keys), keys) < 0) return -1;
  for (int k = 1; k < 2048; k++) {
    if (!(keys[k / 8] & (1 << (k % 8)))) continue;
    struct ev e[2] = {{0, 0, EV_KEY_TYPE, (uint16_t)k, 0}, {0, 0, EV_SYN_TYPE, 0, 0}};
    if (write(out, e, sizeof e) != sizeof e) return -1;
  }
  return 0;
}

/* Answers stdin. Returns 0 to go on, or why to stop. */
static int read_commands(uint64_t *last_keepalive) {
  char b[64];
  ssize_t n = read(0, b, sizeof b);
  if (n < 0 && (errno == EAGAIN || errno == EINTR)) return 0;
  if (n <= 0) return STDIN_CLOSED;
  *last_keepalive = now_ms();
  for (ssize_t i = 0; i < n; i++)
    if (b[i] == 'Q') stopping = 1;
  return 0;
}

/*
 * Before the grab: wait (up to 5 s, answering keepalives) until no key is
 * down on either device, and drop what is queued on the source, which LG has
 * already had. A key grabbed mid-press would never be lifted for LG.
 */
static int wait_until_idle(int in, int out, uint64_t *last_keepalive) {
  uint64_t deadline = now_ms() + 5000;
  for (;;) {
    struct ev queued[64];
    while (read(in, queued, sizeof queued) > 0) {}
    int held_in = any_key_down(in), held_out = any_key_down(out);
    if (held_in < 0 || held_out < 0) return SOURCE_GONE;
    if (!held_in && !held_out) return 0;
    if (now_ms() >= deadline) return KEYS_HELD;
    if (now_ms() - *last_keepalive > KEEPALIVE_MS) return KEEPALIVE;
    struct pollfd p = {0, POLLIN, 0};
    if (poll(&p, 1, 50) > 0) {
      if (p.revents & (POLLHUP | POLLERR)) return STDIN_CLOSED;
      int why = read_commands(last_keepalive);
      if (why) return why;
    }
    if (stopping) return OK;
  }
}

int main(void) {
  signal(SIGPIPE, SIG_IGN);
  signal(SIGTERM, on_signal);
  signal(SIGINT, on_signal);
  if (prepare_output() < 0) return STDOUT_FAILED;
  fcntl(0, F_SETFL, fcntl(0, F_GETFL) | O_NONBLOCK);

  /* One relay at a time; another (Home Helper's) would fail at the grab. */
  int lock = open(LOCK_PATH, O_RDWR | O_CREAT | O_CLOEXEC, 0600);
  if (lock < 0 || flock(lock, LOCK_EX | LOCK_NB) < 0) {
    report("FAIL running\n");
    return RUNNING;
  }

  int out = find_device(SIBLING, O_RDWR);
  if (out < 0) { report("FAIL no-sibling\n"); return NO_SIBLING; }
  int in = find_device(SOURCE, O_RDONLY);
  if (in < 0) { report("FAIL no-source\n"); return NO_SOURCE; }
  if (!same_capabilities(in, out)) { report("FAIL mismatch\n"); return MISMATCH; }

  uint64_t last_keepalive = now_ms();
  int reason = wait_until_idle(in, out, &last_keepalive);
  if (reason || stopping) {
    if (reason == KEYS_HELD) report("FAIL keys-held\n");
    report("EXIT %d\n", reason);
    return reason;
  }
  if (ioctl(in, GRAB, 1) < 0) { report("FAIL grab\n"); return GRAB_FAILED; }
  report("READY\n");

  struct filter f = {0};
  struct pollfd p[2] = {{in, POLLIN, 0}, {0, POLLIN, 0}};
  while (!stopping && !output_failed && !reason) {
    if (now_ms() - last_keepalive > KEEPALIVE_MS) { reason = KEEPALIVE; break; }
    int r = poll(p, 2, 50);
    if (r < 0) {
      if (errno == EINTR) continue;
      reason = POLL_FAILED;
      break;
    }
    if (p[1].revents & (POLLHUP | POLLERR)) { reason = STDIN_CLOSED; break; }
    if (p[1].revents & POLLIN) reason = read_commands(&last_keepalive);
    if (p[0].revents & (POLLHUP | POLLERR | POLLNVAL)) { reason = SOURCE_GONE; break; }
    if (!(p[0].revents & POLLIN) || reason) continue;

    struct ev e[64];
    ssize_t n = read(in, e, sizeof e);
    if (n < 0 && (errno == EAGAIN || errno == EINTR)) continue;
    if (n < 0 && errno == ENODEV) { reason = SOURCE_GONE; break; }
    if (n <= 0 || n % sizeof e[0]) { reason = READ_FAILED; break; }
    for (int i = 0; i < (int)(n / sizeof e[0]) && !reason; i++) {
      switch (filter_event(&f, &e[i], now_ms())) {
        case HOME_DOWN: report("HOME 1\n"); break;
        case HOME_UP: report("HOME 0\n"); break;
        case DROP: break;
        case RELEASE:
          if (e[i].code == HOME_KEY) {
            report("HOME 0\n");
            report("RELEASED\n");
            reason = RELEASED;
          } else {
            reason = EVENTS_LOST;
          }
          break;
        default:
          if (write(out, &e[i], sizeof e[i]) != sizeof e[i]) reason = WRITE_FAILED;
      }
    }
  }
  if (output_failed && !reason) reason = STDOUT_FAILED;

  /* Lift what is down in the sibling before letting go of the remote. */
  int cleanup = 0;
  if (release_keys(out) < 0 && reason != SOURCE_GONE) cleanup = 1;
  if (ioctl(in, GRAB, 0) < 0 && reason != SOURCE_GONE) cleanup = 1;
  close(in);
  close(out);
  if (cleanup) report("FAIL cleanup\n");
  report("EXIT %d\n", cleanup ? CLEANUP_FAILED : reason);
  return cleanup ? CLEANUP_FAILED : reason;
}
