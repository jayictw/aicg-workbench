/* Hosted CI only. No production credential or Agent grant is used. */
#include <CoreFoundation/CoreFoundation.h>
#include <Security/Security.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <unistd.h>

static int same_peer(int fd, uid_t expected_uid, pid_t expected_pid) {
  uid_t uid;
  gid_t gid;
  pid_t pid;
  socklen_t len = sizeof pid;
  return getpeereid(fd, &uid, &gid) == 0 && uid == expected_uid &&
         getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID, &pid, &len) == 0 &&
         len == sizeof pid && pid == expected_pid;
}

static int unix_probe(void) {
  alarm(10);
  char root[] = "/tmp/aicg-peer-XXXXXX";
  if (mkdtemp(root) == NULL) return 1;
  struct sockaddr_un addr = {0};
  addr.sun_family = AF_UNIX;
  addr.sun_len = sizeof addr;
  snprintf(addr.sun_path, sizeof addr.sun_path, "%s/socket", root);
  int server = socket(AF_UNIX, SOCK_STREAM, 0);
  int result = 1;
  if (server < 0 || bind(server, (const struct sockaddr *)&addr, sizeof addr) != 0 ||
      listen(server, 1) != 0) goto cleanup;

  pid_t parent = getpid();
  pid_t child = fork();
  if (child < 0) goto cleanup;
  if (child == 0) {
    close(server);
    int peer = socket(AF_UNIX, SOCK_STREAM, 0);
    int verified = peer >= 0 && connect(peer, (const struct sockaddr *)&addr, sizeof addr) == 0 &&
      same_peer(peer, geteuid(), parent) && !same_peer(peer, geteuid(), getpid());
    char ready;
    verified = verified && read(peer, &ready, 1) == 1 && ready == 1;
    if (peer >= 0) close(peer);
    _exit(verified ? 0 : 1);
  }
  int peer = accept(server, NULL, NULL);
  int accepted = peer >= 0 && same_peer(peer, geteuid(), child) &&
    !same_peer(peer, geteuid(), parent) && !same_peer(peer, geteuid() + 1, child);
  if (accepted) accepted = send(peer, (const char[]){1}, 1, 0) == 1;
  if (peer >= 0) close(peer);
  int status;
  if (waitpid(child, &status, 0) == child && WIFEXITED(status) &&
      WEXITSTATUS(status) == 0 && accepted) result = 0;
cleanup:
  if (server >= 0) close(server);
  unlink(addr.sun_path);
  rmdir(root);
  alarm(0);
  return result;
}

static int keychain_probe(void) {
  unsigned char bytes[32];
  if (SecRandomCopyBytes(kSecRandomDefault, sizeof bytes, bytes) != errSecSuccess) return 1;
  CFUUIDRef uuid = CFUUIDCreate(NULL);
  CFStringRef identifier = CFUUIDCreateString(NULL, uuid);
  CFDataRef secret = CFDataCreate(NULL, bytes, sizeof bytes);
  const void *keys[] = {kSecClass, kSecAttrService, kSecAttrAccount};
  const void *values[] = {kSecClassGenericPassword, CFSTR("AICG disposable CI synthetic probe"), identifier};
  CFDictionaryRef lookup = CFDictionaryCreate(NULL, keys, values, 3,
    &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  CFMutableDictionaryRef add = CFDictionaryCreateMutableCopy(NULL, 0, lookup);
  CFDictionarySetValue(add, kSecValueData, secret);
  CFMutableDictionaryRef read = CFDictionaryCreateMutableCopy(NULL, 0, lookup);
  CFDictionarySetValue(read, kSecReturnData, kCFBooleanTrue);
  CFDictionarySetValue(read, kSecMatchLimit, kSecMatchLimitOne);

  /* This affects interaction in this fixture process only. No Keychain preferences, identities or ACLs are changed. */
  OSStatus status = SecKeychainSetUserInteractionAllowed(false);
  if (status == errSecSuccess) status = SecItemAdd(add, NULL);
  if (status != errSecSuccess) {
    fprintf(stderr, "AICG_DARWIN_KEYCHAIN_ADD_STATUS=%d\n", (int)status);
    return 1;
  }
  CFTypeRef fetched = NULL;
  OSStatus found = SecItemCopyMatching(read, &fetched);
  int matches = found == errSecSuccess && fetched != NULL && CFEqual(fetched, secret);
  if (fetched) CFRelease(fetched);
  OSStatus removed = SecItemDelete(lookup);
  fetched = NULL;
  OSStatus after = SecItemCopyMatching(read, &fetched);
  if (fetched) CFRelease(fetched);

  CFRelease(read);
  CFRelease(add);
  CFRelease(lookup);
  CFRelease(secret);
  CFRelease(identifier);
  CFRelease(uuid);
  memset(bytes, 0, sizeof bytes);
  if (!matches || removed != errSecSuccess || after != errSecItemNotFound) {
    fprintf(stderr, "AICG_DARWIN_KEYCHAIN_READ_DELETE_STATUS=%d,%d,%d\n",
      (int)found, (int)removed, (int)after);
    return 1;
  }
  return 0;
}

int main(void) {
  int peer = unix_probe();
  printf("AICG_DARWIN_UNIX_PEER_%s\n", peer ? "FAIL" : "PASS");
  int keychain = keychain_probe();
  printf("AICG_DARWIN_SYNTHETIC_KEYCHAIN_%s\n", keychain ? "FAIL" : "PASS");
  return peer || keychain;
}
