#include <CoreFoundation/CoreFoundation.h>
#include <Security/Security.h>
#include <fcntl.h>
#include <stddef.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>

static napi_value local_error(napi_env env, const char *code) {
  napi_throw_error(env, code, code);
  return NULL;
}

static napi_value local_socket(napi_env env, napi_callback_info info) {
  napi_value arg, result;
  void *mode;
  size_t count = 1, len;
  struct sockaddr_un address = { .sun_family = AF_UNIX };
  if (napi_get_cb_info(env, info, &count, &arg, NULL, &mode) != napi_ok ||
      count != 1 ||
      napi_get_value_string_utf8(env, arg, NULL, 0, &len) != napi_ok ||
      len == 0 || len >= sizeof address.sun_path ||
      napi_get_value_string_utf8(env, arg, address.sun_path, sizeof address.sun_path, &len) != napi_ok ||
      strlen(address.sun_path) != len)
    return local_error(env, "MCP_SOCKET_PATH");
  const socklen_t size = (socklen_t)(offsetof(struct sockaddr_un, sun_path) + len + 1);
  address.sun_len = (unsigned char)size;
  int fd = socket(AF_UNIX, SOCK_STREAM, 0);
  if (fd < 0) return local_error(env, "MCP_SOCKET_OPEN");
  int rc = fcntl(fd, F_SETFD, FD_CLOEXEC);
  if (rc == 0 && mode) {
    rc = fcntl(fd, F_SETFL, O_NONBLOCK);
    if (rc == 0) rc = bind(fd, (struct sockaddr *)&address, size);
    if (rc == 0 && (chmod(address.sun_path, 0600) || listen(fd, 4))) {
      unlink(address.sun_path);
      rc = -1;
    }
  } else if (rc == 0) {
    rc = connect(fd, (struct sockaddr *)&address, size);
  }
  if (rc != 0) {
    close(fd);
    return local_error(env, "MCP_SOCKET_OPEN");
  }
  return napi_create_int32(env, fd, &result) == napi_ok ? result : NULL;
}

static napi_value local_peer(napi_env env, napi_callback_info info) {
  napi_value arg, result, value;
  void *mode;
  size_t count = 1;
  int32_t fd;
  if (napi_get_cb_info(env, info, &count, &arg, NULL, &mode) != napi_ok ||
      count != 1 || napi_get_value_int32(env, arg, &fd) != napi_ok || fd < 0)
    return local_error(env, "MCP_SOCKET_OPEN");
  if (mode) {
    fd = accept(fd, NULL, NULL);
    if (fd < 0 && (errno == EWOULDBLOCK || errno == EAGAIN)) {
      return napi_get_null(env, &result) == napi_ok ? result : NULL;
    }
    if (fd < 0) return local_error(env, "MCP_SOCKET_ACCEPT");
    if (fcntl(fd, F_SETFD, FD_CLOEXEC) < 0) {
      close(fd);
      return local_error(env, "MCP_SOCKET_ACCEPT");
    }
  }
  uid_t uid;
  gid_t gid;
  pid_t pid = 0;
  socklen_t size = sizeof pid;
  if (getpeereid(fd, &uid, &gid) != 0 || uid != geteuid() ||
      getsockopt(fd, SOL_LOCAL, LOCAL_PEERPID, &pid, &size) != 0 || size != sizeof pid || pid < 1) {
    if (mode) close(fd);
    return local_error(env, "MCP_PEER_IDENTITY");
  }
  if (napi_create_object(env, &result) != napi_ok ||
      napi_create_int32(env, fd, &value) != napi_ok ||
      napi_set_named_property(env, result, "fd", value) != napi_ok ||
      napi_create_int32(env, pid, &value) != napi_ok ||
      napi_set_named_property(env, result, "pid", value) != napi_ok) return NULL;
  return result;
}

static napi_value local_secret(napi_env env, napi_callback_info info) {
  napi_value args[2], result;
  void *mode;
  size_t count = 2, len;
  char service[160], account[80];
  if (napi_get_cb_info(env, info, &count, args, NULL, &mode) != napi_ok || count != 2 ||
      napi_get_value_string_utf8(env, args[0], service, sizeof service, &len) != napi_ok || len != 88 ||
      napi_get_value_string_utf8(env, args[1], account, sizeof account, &len) != napi_ok || len != 47)
    return local_error(env, "MCP_CONNECTION_PROOF");
  CFStringRef ns = CFStringCreateWithCString(NULL, service, kCFStringEncodingUTF8);
  CFStringRef id = CFStringCreateWithCString(NULL, account, kCFStringEncodingUTF8);
  CFMutableDictionaryRef query = CFDictionaryCreateMutable(NULL, 0, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  CFDictionarySetValue(query, kSecClass, kSecClassGenericPassword);
  CFDictionarySetValue(query, kSecAttrService, ns);
  CFDictionarySetValue(query, kSecAttrAccount, id);
  OSStatus status;
  CFTypeRef item = NULL;
  if (mode == (void *)1) {
    unsigned char bytes[32];
    status = SecRandomCopyBytes(kSecRandomDefault, sizeof bytes, bytes);
    if (status == errSecSuccess) {
      CFDataRef data = CFDataCreate(NULL, bytes, sizeof bytes);
      CFDictionarySetValue(query, kSecValueData, data);
      status = SecItemAdd(query, NULL);
      CFRelease(data);
    }
  } else if (mode == (void *)2) {
    status = SecItemDelete(query);
  } else {
    CFDictionarySetValue(query, kSecReturnData, kCFBooleanTrue);
    CFDictionarySetValue(query, kSecMatchLimit, kSecMatchLimitOne);
    status = SecItemCopyMatching(query, &item);
  }
  CFRelease(query);
  CFRelease(ns);
  CFRelease(id);
  if (status == errSecSuccess && !mode) {
    if (item && CFGetTypeID(item) == CFDataGetTypeID() && CFDataGetLength(item) == 32) {
      const napi_status copied = napi_create_buffer_copy(env, 32, CFDataGetBytePtr(item), NULL, &result);
      CFRelease(item);
      return copied == napi_ok ? result : NULL;
    }
    status = errSecDecode;
  }
  if (item) CFRelease(item);
  if (status != errSecSuccess) return local_error(env, "MCP_KEYCHAIN_UNAVAILABLE");
  return napi_get_undefined(env, &result) == napi_ok ? result : NULL;
}
