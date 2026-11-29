#include <errno.h>
#include <libproc.h>
#include <signal.h>
#include <node_api.h>
#include <sys/file.h>
#include <sys/stat.h>
#include "mcp/darwin-local-native.h"

static napi_value try_lock(napi_env env, napi_callback_info info) {
  napi_value arg, result;
  size_t count = 1;
  int32_t fd;
  if (napi_get_cb_info(env, info, &count, &arg, NULL, NULL) != napi_ok ||
      count != 1 || napi_get_value_int32(env, arg, &fd) != napi_ok || fd < 0) {
    napi_throw_type_error(env, "DARWIN_LOCK_ARGUMENT", "Expected an open descriptor");
    return NULL;
  }
  const int outcome = flock(fd, LOCK_EX | LOCK_NB);
  if (outcome != 0 && errno != EWOULDBLOCK) {
    napi_throw_error(env, "DARWIN_LOCK_SYSTEM", "Kernel lock could not be verified");
    return NULL;
  }
  if (napi_get_boolean(env, outcome == 0, &result) != napi_ok) return NULL;
  return result;
}

static napi_value process_identity(napi_env env, napi_callback_info info) {
  napi_value arg, result, value;
  size_t count = 1;
  int32_t pid;
  if (napi_get_cb_info(env, info, &count, &arg, NULL, NULL) != napi_ok ||
      count != 1 || napi_get_value_int32(env, arg, &pid) != napi_ok || pid < 1) {
    napi_throw_type_error(env, "DARWIN_PROCESS_ARGUMENT", "Expected a positive process ID");
    return NULL;
  }

  struct proc_bsdinfo before, after;
  char executable[PROC_PIDPATHINFO_MAXSIZE];
  const char *state = "unknown";
  if (proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &before, sizeof before) == sizeof before &&
      proc_pidpath(pid, executable, sizeof executable) > 0 &&
      proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &after, sizeof after) == sizeof after &&
      before.pbi_start_tvsec == after.pbi_start_tvsec &&
      before.pbi_start_tvusec == after.pbi_start_tvusec &&
      before.pbi_ppid == after.pbi_ppid) {
    state = "alive";
  } else if (kill(pid, 0) == -1 && errno == ESRCH) {
    state = "dead";
  }

  if (napi_create_object(env, &result) != napi_ok ||
      napi_create_string_utf8(env, state, NAPI_AUTO_LENGTH, &value) != napi_ok ||
      napi_set_named_property(env, result, "state", value) != napi_ok) return NULL;
  if (state[0] == 'a') {
    double created = (double)after.pbi_start_tvsec * 1000 + after.pbi_start_tvusec / 1000;
    if (napi_create_int32(env, pid, &value) != napi_ok ||
        napi_set_named_property(env, result, "pid", value) != napi_ok ||
        napi_create_uint32(env, after.pbi_ppid, &value) != napi_ok ||
        napi_set_named_property(env, result, "parentPid", value) != napi_ok ||
        napi_create_double(env, created, &value) != napi_ok ||
        napi_set_named_property(env, result, "createdAtMs", value) != napi_ok ||
        napi_create_string_utf8(env, executable, NAPI_AUTO_LENGTH, &value) != napi_ok ||
        napi_set_named_property(env, result, "exe", value) != napi_ok) return NULL;
  }
  return result;
}

static napi_value init(napi_env env, napi_value exports) {
  const napi_property_descriptor functions[] = {
    { "tryLock", NULL, try_lock, NULL, NULL, NULL, napi_default, NULL },
    { "processIdentity", NULL, process_identity, NULL, NULL, NULL, napi_default, NULL },
    { "listenLocal", NULL, local_socket, NULL, NULL, NULL, napi_default, (void *)1 },
    { "connectLocal", NULL, local_socket, NULL, NULL, NULL, napi_default, NULL },
    { "acceptLocal", NULL, local_peer, NULL, NULL, NULL, napi_default, (void *)1 },
    { "peerLocal", NULL, local_peer, NULL, NULL, NULL, napi_default, NULL },
    { "createSecret", NULL, local_secret, NULL, NULL, NULL, napi_default, (void *)1 },
    { "deleteSecret", NULL, local_secret, NULL, NULL, NULL, napi_default, (void *)2 },
    { "readSecret", NULL, local_secret, NULL, NULL, NULL, napi_default, NULL },
  };
  if (napi_define_properties(env, exports, sizeof functions / sizeof functions[0], functions) != napi_ok) return NULL;
  return exports;
}
NAPI_MODULE(NODE_GYP_MODULE_NAME, init)
