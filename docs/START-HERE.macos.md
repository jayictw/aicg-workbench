# AICG Workbench V1.1.0 macOS 离线测试包（未签名）

- Apple Silicon（M 系列）选择 `arm64`，Intel Mac 选择 `x64`。
- 先运行 `shasum -a 256 -c SHA256SUMS.txt` 校验，再解压并将 `AICG Workbench.app` 放入目标「应用程序」位置后首次启动。
- 本包未使用 Apple Developer ID 签名或公证；如需本机测试放行，可执行：
  ```sh
  xattr -dr com.apple.quarantine "/Applications/AICG Workbench.app"
  ```
- 本离线测试包禁用外部供应商联网，仅供画布、UI v2、3D 摄影棚、本地保存与本机 stdio MCP 验收。数据独立存于 `~/Library/Application Support/AICG Workbench`。授权见 `ThirdPartyNotices`。

## English

Choose `arm64` for Apple Silicon or `x64` for Intel. Verify with `shasum -a 256 -c SHA256SUMS.txt`, extract, and place `AICG Workbench.app` in its intended Applications folder before first launch. This unsigned offline-test build disables external supplier network calls and stores data in `~/Library/Application Support/AICG Workbench`. See `ThirdPartyNotices` for licenses.
