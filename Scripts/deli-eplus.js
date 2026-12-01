/*
 * 得力 e+（SmartOffice）开屏/运营广告清洗
 * 主机：v2-app.delicloud.com / qt-api.delicloud.com / h5.delicloud.com / api.delicloud.com
 * 不能整域 REJECT（打卡等业务同域），只 scrub 响应 JSON 里的广告字段。
 */
const AD_KEY = /(?:^|[_./-])(ads?|adinfo|adlist|adslot|adunit|advert|advertise|advertisement|banner|popup|promo|promote|marketing|operate|operation|placement|splash|startup|welcome|openscreen|open_screen|open-screen|creative|material|topon|taku|anythink|gromore|pangle|sigmob|mediation)(?:$|[_./-])/i;

function scrub(node) {
  if (Array.isArray(node)) {
    return node.map(scrub).filter((x) => x !== undefined && x !== null);
  }
  if (node && typeof node === "object") {
    const out = {};
    for (const [k, v] of Object.entries(node)) {
      if (AD_KEY.test(k)) continue;
      out[k] = scrub(v);
    }
    return out;
  }
  return node;
}

let body = $response.body;
if (!body) {
  $done({});
} else {
  try {
    const obj = JSON.parse(body);
    body = JSON.stringify(scrub(obj));
  } catch (_) {
    // 非 JSON：原样放行
  }
  $done({ body });
}
