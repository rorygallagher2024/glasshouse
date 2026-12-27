/* Pass audio reports, volume presses and their releases to the parent as two-byte records.
 * With --initial, send one Give Audio Status to the audio system.
 * LG's EIM keeps its logical addresses and handles all remote keys. */
#define _POSIX_C_SOURCE 200809L
#include <errno.h>
#include <fcntl.h>
#include <linux/cec.h>
#include <poll.h>
#include <stdint.h>
#include <string.h>
#include <sys/ioctl.h>
#include <unistd.h>

_Static_assert(CEC_S_MODE == 0x40046109 && CEC_RECEIVE == 0xc0386106 &&
               CEC_ADAP_G_CAPS == 0xc04c6100 && CEC_TRANSMIT == 0xc0386105, "unexpected Linux CEC ABI");

/* Use the default non-exclusive initiator. Leave the reply to the monitor
 * so it arrives in order with any keys, and only once. */
static void ask_volume(void) {
    int tx = open("/dev/cec0", O_RDWR);
    if (tx < 0) return;
    struct cec_msg request = {.len = 2, .msg = {0x05, CEC_MSG_GIVE_AUDIO_STATUS}};
    (void)ioctl(tx, CEC_TRANSMIT, &request);
    close(tx);
}

int main(int argc, char **argv) {
    int fd = open("/dev/cec0", O_RDONLY | O_NONBLOCK);
    uint32_t mode = CEC_MODE_MONITOR;
    if (fd < 0 || ioctl(fd, CEC_S_MODE, &mode)) return 1;
    if (argc == 2 && !strcmp(argv[1], "--probe")) {
        struct cec_caps caps = {0};
        int can_ask = !ioctl(fd, CEC_ADAP_G_CAPS, &caps) && (caps.capabilities & CEC_CAP_TRANSMIT);
        return write(1, can_ask ? "Q" : "R", 1) == 1 ? 0 : 1;
    }
    if (argc == 2 && !strcmp(argv[1], "--initial")) ask_volume();
    else if (argc != 1) return 1;

    /* EOF on stdin stops an idle monitor. Never block behind a stalled parent. */
    int flags = fcntl(1, F_GETFL);
    if (flags < 0 || fcntl(1, F_SETFL, flags | O_NONBLOCK)) return 1;
    /* Older helpers never announce release support. */
    if (write(1, "P\0", 2) != 2) return 1;
    int volume_pressed = 0;
    for (;;) {
        struct pollfd fds[] = {{0, POLLIN, 0}, {fd, POLLIN, 0}, {1, 0, 0}};
        if (poll(fds, 3, -1) < 0 || fds[2].revents ||
            (fds[1].revents & (POLLERR | POLLHUP | POLLNVAL))) return 1;
        if (fds[0].revents) return 0;
        struct cec_msg m = {0};
        if (ioctl(fd, CEC_RECEIVE, &m)) {
            if (errno == EAGAIN) continue;
            return 1;
        }
        if (!cec_msg_status_is_ok(&m)) continue;
        unsigned char pair[2] = {0, 0};
        if (m.len == 3 && (m.msg[0] == 0x50 || m.msg[0] == 0x5f) && m.msg[1] == 0x7a) {
            pair[0] = 'L';
            pair[1] = m.msg[2];
        } else if (m.len >= 3 && m.msg[0] == 0x05 && m.msg[1] == 0x44) {
            volume_pressed = m.len == 3 && (m.msg[2] == 0x41 || m.msg[2] == 0x42);
            if (!volume_pressed) continue;
            pair[0] = 'K';
            pair[1] = m.msg[2];
        } else if (volume_pressed && m.len == 2 && m.msg[0] == 0x05 && m.msg[1] == 0x45) {
            volume_pressed = 0;
            pair[0] = 'R';
        } else continue;
        if (write(1, pair, 2) != 2) return 1;
    }
}
