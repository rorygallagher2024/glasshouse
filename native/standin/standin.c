/*
 * standin.c - answers a few Luna calls in place of a service of LG's that
 * Glasshouse holds down (lib/services.js, native/standin/README.md).
 *
 * A held program that only exits leaves whoever calls it waiting: the service
 * hub starts it, and sends no error when it goes. LG's Settings waits for
 * com.webos.service.update/getExpertMode before its Bluetooth list, and Home
 * Assistant for getCurrentSWInformation before it connects (#2982).
 *
 * The hub ties a service's name to the path of its program, so this is mounted
 * over that path and the hub starts it when something calls. It answers from a
 * file, one method a line:
 *
 *     getExpertMode {"returnValue":true,"expertMode":false}
 *
 * and exits once nothing has asked for a while and nobody is subscribed.
 *
 * LG's voice services are started by systemd and not by the hub, so there
 * lib/services.js starts this itself, names the service, and it stays:
 *
 *     /usr/sbin/voiceconductor <answers file> com.webos.service.voiceconductor
 *
 * Every call it has no answer for is refused at once, so one with an empty file
 * is of use too: its callers no longer wait.
 *
 * The TV's own Luna and GLib libraries are opened as it runs, so one build
 * suits every webOS version. Without them it exits, as the plain stub does.
 */
#include <dlfcn.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef ANSWERS
#define ANSWERS "/var/lib/tvweb/standin-update.conf"
#endif
#define SERVICE "com.webos.service.update"
#define MAX_METHODS 16
#define IDLE_S 60

typedef struct LSHandle LSHandle;
typedef struct LSMessage LSMessage;
/* LSError is 28 bytes on these TVs; the room to spare is for one that grew. */
typedef union { long align; char room[128]; } LSError;
typedef bool (*LSMethodFunction)(LSHandle *, LSMessage *, void *);
typedef struct { const char *name; LSMethodFunction function; unsigned int flags; } LSMethod;

static struct {
    bool (*error_init)(LSError *);
    void (*error_free)(LSError *);
    bool (*reg)(const char *, LSHandle **, LSError *);
    bool (*reg_pub_priv)(const char *, LSHandle **, bool, LSError *);
    bool (*category)(LSHandle *, const char *, LSMethod *, void *, void *, LSError *);
    bool (*attach)(LSHandle *, void *, LSError *);
    const char *(*method)(LSMessage *);
    bool (*is_subscription)(LSMessage *);
    bool (*subscribe)(LSHandle *, const char *, LSMessage *, LSError *);
    unsigned int (*subscribers)(LSHandle *, const char *);
    bool (*respond)(LSMessage *, const char *, LSError *);
    void *(*loop_new)(void *, int);
    void (*loop_run)(void *);
    unsigned int (*timeout_s)(unsigned int, int (*)(void *), void *);
} api;

static LSMethod methods[MAX_METHODS + 1];
static const char *answers[MAX_METHODS];
static int count;
static LSHandle *handles[2];
static int asked = 1;

static bool answer(LSHandle *handle, LSMessage *message, void *ctx) {
    const char *name = api.method(message);
    char out[2048];
    LSError err;
    bool subscribed = false;
    int i;
    (void)ctx;
    asked = 1;
    for (i = 0; i < count && (!name || strcmp(methods[i].name, name)); i++) {}
    if (i == count) return false;
    api.error_init(&err);
    if (api.is_subscription(message) && !(subscribed = api.subscribe(handle, name, message, &err))) {
        api.error_free(&err);
        api.error_init(&err);
    }
    /* The file's answer, less its opening brace, after what this one call decides. */
    snprintf(out, sizeof out, "{\"subscribed\":%s,%s", subscribed ? "true" : "false", answers[i] + 1);
    if (!api.respond(message, out, &err)) api.error_free(&err);
    return true;
}

/* Two quiet turns in a row with nobody subscribed end it: the hub starts it again for the next call. */
static int idle(void *ctx) {
    int h, i;
    (void)ctx;
    if (asked) { asked = 0; return 1; }
    for (h = 0; h < 2; h++) {
        for (i = 0; handles[h] && i < count; i++) if (api.subscribers(handles[h], methods[i].name)) return 1;
    }
    exit(0);
}

static bool load(const char *path) {
    static char text[8192];
    FILE *f = fopen(path, "r");
    char *line, *rest = text, *brace;
    size_t n;
    if (!f) return false;
    n = fread(text, 1, sizeof text - 1, f);
    fclose(f);
    text[n] = '\0';
    while (count < MAX_METHODS && (line = strsep(&rest, "\n"))) {
        brace = strstr(line, " {");
        if (!brace || brace == line || brace[2] == '\0' || brace[2] == '}') continue;
        *brace = '\0';
        methods[count].name = line;
        methods[count].function = answer;
        answers[count++] = brace + 1;
    }
    return count > 0;
}

static void *lib(const char *versioned, const char *plain) {
    void *l = dlopen(versioned, RTLD_NOW | RTLD_GLOBAL);
    return l ? l : dlopen(plain, RTLD_NOW | RTLD_GLOBAL);
}

/* POSIX has dlsym's result written through a pointer to the function pointer. */
static bool find(void *l, const char *name, void *into) {
    void *p = l ? dlsym(l, name) : NULL;
    memcpy(into, &p, sizeof p);
    return p != NULL;
}

int main(int argc, char **argv) {
    void *ls, *glib, *loop;
    LSError err;
    int h, up = 0;
    const char *service = argc > 2 ? argv[2] : SERVICE;
    if (!load(argc > 1 ? argv[1] : ANSWERS) && argc <= 2) return 0;
    glib = lib("libglib-2.0.so.0", "libglib-2.0.so");
    ls = lib("libluna-service2.so.3", "libluna-service2.so");
    if (!find(ls, "LSErrorInit", &api.error_init) || !find(ls, "LSErrorFree", &api.error_free) ||
        !find(ls, "LSRegisterCategory", &api.category) || !find(ls, "LSGmainAttach", &api.attach) ||
        !find(ls, "LSMessageGetMethod", &api.method) || !find(ls, "LSMessageIsSubscription", &api.is_subscription) ||
        !find(ls, "LSSubscriptionAdd", &api.subscribe) || !find(ls, "LSMessageRespond", &api.respond) ||
        !find(ls, "LSSubscriptionGetHandleSubscribersCount", &api.subscribers) ||
        !find(glib, "g_main_loop_new", &api.loop_new) || !find(glib, "g_main_loop_run", &api.loop_run) ||
        !find(glib, "g_timeout_add_seconds", &api.timeout_s)) return 0;
    find(ls, "LSRegister", &api.reg);
    find(ls, "LSRegisterPubPriv", &api.reg_pub_priv);
    loop = api.loop_new(NULL, 0);
    /* The public and the private bus, as LG's own updater registers. A TV with one bus refuses the second. */
    for (h = 0; h < 2; h++) {
        bool ok;
        api.error_init(&err);
        if (api.reg_pub_priv) ok = api.reg_pub_priv(service, &handles[h], h == 1, &err);
        else ok = h == 0 && api.reg && api.reg(service, &handles[h], &err);
        ok = ok && api.category(handles[h], "/", methods, NULL, NULL, &err) && api.attach(handles[h], loop, &err);
        if (ok) up++;
        else { fprintf(stderr, "standin: bus %d not taken\n", h); handles[h] = NULL; api.error_free(&err); }
    }
    if (!up) return 0;
    if (argc <= 2) api.timeout_s(IDLE_S / 2, idle, NULL);
    api.loop_run(loop);
    return 0;
}
