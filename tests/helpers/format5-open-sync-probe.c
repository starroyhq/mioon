#define _GNU_SOURCE
#include <dlfcn.h>
#include <stdlib.h>
#include <unistd.h>

/* The test child brackets just the real open. Report one byte per libc
 * invocation on its private pipe (fd 3), without changing SQLite's I/O. */
static void record_sync(char operation) {
    const char *phase = getenv("MIOON_TEST_OPEN_SYNC_PHASE");
    if (!phase) return;
    if (phase[0] == 'c') operation += 'a' - 'A';
    else if (phase[0] != 'o') return;
    if (write(3, &operation, 1) != 1) _exit(125);
}

int fsync(int fd) {
    int (*original)(int) = dlsym(RTLD_NEXT, "fsync");
    if (!original) _exit(125);
    record_sync('F');
    return original(fd);
}

int fdatasync(int fd) {
    int (*original)(int) = dlsym(RTLD_NEXT, "fdatasync");
    if (!original) _exit(125);
    record_sync('D');
    return original(fd);
}
