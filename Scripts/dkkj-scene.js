/*
 * 动卡空间 scene-info / 营销接口：直接本地空 JSON，避免首页 DSP/banner。
 */
$done({
  response: {
    status: 200,
    headers: { "Content-Type": "application/json" },
    body: "{}",
  },
});
