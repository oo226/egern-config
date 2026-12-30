/*
 * 腾讯体育浮层 / 活动弹窗清理脚本。
 *
 * 已确认的处理链路：
 * 1. CoinLayer：“做任务免费看比赛 / 看广告得会员”金币任务会员弹层
 * 2. GetColumn -> forceNotice：赛事栏目强制弹窗
 * 3. ColumnWidget：首页悬浮运营入口、活动组件
 * 4. MatchWidgets：直播间右下角浮窗小广告（如免费公益/小程序推广）与横幅推广，完整保留「竞猜」(guessWidget / quiz)
 */

function isQuizWidget(item) {
  if (!item || typeof item !== "object") return false;
  const widgetType = String(
    item?.reportTransInfo?.widget_type || ""
  ).toLowerCase();
  const innerParam = String(item?.jumpData?.param?.innerParam || "");
  const jumpUrl = String(item?.jumpData?.param?.url || "");

  return (
    widgetType === "quiz" ||
    widgetType === "guess" ||
    /lottery\/quiz|liveguess/i.test(innerParam) ||
    /lottery\/quiz|liveguess/i.test(jumpUrl)
  );
}


const url = ($request && $request.url) || "";

if (typeof $response === "undefined") {
  const headers = ($request && $request.headers) || {};
  let ua = "";
  for (const k of Object.keys(headers)) {
    if (k.toLowerCase() === "user-agent") {
      ua = String(headers[k] || "");
      break;
    }
  }
  if (/QQSports/i.test(ua)) {
    $done({
      response: {
        status: 200,
        headers: { "Content-Type": "application/proto" },
        body: ""
      }
    });
  } else {
    $done({});
  }
} else if (
  /^https?:\/\/(?:app|matchweb)\.sports\.qq\.com\/trpc\.dorae\.coin\.Coin\/ADTask(?:\?.*)?$/.test(
    url
  )
) {
  $done({
    body: JSON.stringify({
      code: 0,
      data: { adTasks: [] },
      traceID: ""
    })
  });
} else if (
  /^https?:\/\/matchweb\.sports\.qq\.com\/trpc\.dorae\.coin\.Coin\/CoinLayer(?:\?.*)?$/.test(
    url
  )
) {
  console.log(
    "TencentSportsFloatBlock: CoinLayer membership task popup blocked."
  );

  $done({
    body: JSON.stringify({
      code: 0,
      data: null,
      traceID: ""
    })
  });
} else if (
  /^https?:\/\/sports\.qq\.com\/sapp\/h5msg\.htm(?:\?.*)?$/.test(url)
) {
  closeH5MessagePopup();
} else {
  try {
    const body = JSON.parse($response.body);
    const data = body?.data;
    let removed = 0;

    /*
     * 比赛直播间挂件 MatchWidgets：
     * - 完整保留 data.guessWidget（「竞猜」入口）
     * - 清理 data.list 中的右下角浮窗小广告（如 BS_MATCH_BTM_RIGHT_WIDGET_V2 / 免费公益 / 小程序导流），仅放行竞猜类项
     * - 清空 data.bannerList 横幅推广
     */
    if (
      /^https?:\/\/app\.sports\.qq\.com\/trpc\.sports_resource\.cgi\.ResourceCGI\/MatchWidgets(?:\?.*)?$/.test(
        url
      )
    ) {
      if (Array.isArray(data?.list) && data.list.length > 0) {
        const beforeLen = data.list.length;
        data.list = data.list.filter((item) => isQuizWidget(item));
        removed += beforeLen - data.list.length;
      }

      if (Array.isArray(data?.bannerList) && data.bannerList.length > 0) {
        removed += data.bannerList.length;
        data.bannerList = [];
      }
    }

    /*
     * 首页悬浮运营入口、活动组件。
     */
    else if (
      /^https?:\/\/app\.sports\.qq\.com\/vaccess\/trpc\.sports_resource\.cgi\.ResourceCGI\/ColumnWidget(?:\?.*)?$/.test(
        url
      )
    ) {
      const title = data?.jumpData?.param?.title || "";
      const widgetUrl = data?.jumpData?.param?.url || "";

      if (data && (data.img || title || widgetUrl)) {
        body.data = null;
        removed = 1;
      }
    }

    /*
     * 赛事栏目 PageCard 强制弹窗。
     */
    else if (
      /^https?:\/\/app\.sports\.qq\.com\/vaccess\/trpc\.sportsbasic\.column\.Column\/GetColumn(?:\?.*)?$/.test(
        url
      )
    ) {
      if (Array.isArray(data?.forceNotice) && data.forceNotice.length > 0) {
        const popupIds = new Set(
          data.forceNotice
            .map((item) => String(item?.id || ""))
            .filter(Boolean)
        );

        removed += data.forceNotice.length;
        data.forceNotice = [];

        if (Array.isArray(data?.newRecommend) && popupIds.size > 0) {
          const beforeCount = data.newRecommend.length;

          data.newRecommend = data.newRecommend.filter(
            (item) => !popupIds.has(String(item?.id || ""))
          );

          removed += beforeCount - data.newRecommend.length;
        }
      }
    }

    console.log(`TencentSportsFloatBlock: removed ${removed} item(s).`);

    $done({
      body: JSON.stringify(body)
    });
  } catch (error) {
    console.log(`TencentSportsFloatBlock error: ${error}`);
    $done({});
  }
}

function closeH5MessagePopup() {
  const closePage = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title></title>
</head>
<body>
<script>
(function () {
  function closeNativePage() {
    try {
      var frame = document.createElement("iframe");
      frame.style.cssText =
        "display:none;width:0;height:0;border:0;position:fixed;left:0;top:0;";
      frame.src = "http://sports.qq.com/jsBridge/close?";
      document.documentElement.appendChild(frame);
    } catch (error) {}

    setTimeout(function () {
      try {
        history.back();
      } catch (error) {}
    }, 150);
  }

  closeNativePage();
}());
</script>
</body>
</html>`;

  console.log("TencentSportsFloatBlock: H5 popup closed.");

  $done({
    body: closePage
  });
}
