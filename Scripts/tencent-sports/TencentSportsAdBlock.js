const url = $request.url;
let body = $response.body;

function parseArgs(raw) {
  const out = {
    vip_tab: "0",
    rec_service: "0"
  };

  // Loon 插件 argument=[{vip_tab},{rec_service}] 传进来的是对象 {vip_tab: "…", rec_service: "…"}
  if (raw && typeof raw === "object") {
    for (const k of Object.keys(raw)) {
      if (raw[k] !== undefined && raw[k] !== null && String(raw[k]).trim() !== "") out[k] = String(raw[k]).trim();
    }
    return out;
  }

  if (typeof raw !== "string" || !raw.trim()) return out;

  const trimmed = raw.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      return parseArgs(JSON.parse(trimmed));
    } catch (_) {}
  }

  for (const part of raw.split("&")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = decodeURIComponent(part.slice(0, eqIndex).trim());
    const val = decodeURIComponent(part.slice(eqIndex + 1).trim());
    out[key] = val;
  }

  return out;
}

function resolveVipTabMode(val) {
  const v = String(val ?? "0").trim().toLowerCase();
  if (
    v === "1" ||
    v === "icon" ||
    v === "clean" ||
    v.includes("简洁") ||
    v.includes("锁死") ||
    v.includes("图标")
  ) {
    return "clean_icon";
  }
  if (v === "2" || v === "keep" || v === "原样保留") {
    return "keep";
  }
  return "remove";
}

function resolveRecServiceMode(val) {
  const v = String(val ?? "0").trim().toLowerCase();
  if (
    v === "1" ||
    v === "no_mall" ||
    v.includes("商城")
  ) {
    return "no_mall";
  }
  if (
    v === "2" ||
    v === "remove_all" ||
    v === "remove" ||
    v.includes("全部去除") ||
    v.includes("全去")
  ) {
    return "remove_all";
  }
  return "keep";
}

const ARGS = parseArgs(typeof $argument !== "undefined" ? $argument : "");
const VIP_TAB_MODE = resolveVipTabMode(ARGS.vip_tab);
const REC_SERVICE_MODE = resolveRecServiceMode(ARGS.rec_service);

function isFeedAd(item) {
  if (!item || typeof item !== "object") return false;

  const report =
    typeof item.report === "string"
      ? item.report
      : JSON.stringify(item.report || {});

  const infoReport =
    typeof item.info?.report === "string"
      ? item.info.report
      : JSON.stringify(item.info?.report || {});

  const jumpUrl =
    item.info?.jumpData?.param?.url ||
    item.info?.jumpData?.param?.iosUrl ||
    "";

  return (
    item.id === "ad" ||
    item.type === 613 ||
    item.reason === "强插" ||
    /"rec_type":"613"/.test(report) ||
    /"is_force_insert":"1"/.test(report) ||
    /"module":"internalbanner"/.test(report) ||
    /"sub_ei":"banner"/.test(report) ||
    /ad\.sports|gdt|advert|internalbanner/i.test(report) ||
    /ad\.sports|gdt|advert|internalbanner/i.test(infoReport) ||
    /waimai\.meituan\.com|gdt\.qq\.com/i.test(jumpUrl)
  );
}

function isHomeVipPromotion(item) {
  const vipPromotion = item?.info?.vipPromotion;

  const ptag =
    vipPromotion?.adReport?.ptag ||
    vipPromotion?.taskReport?.ptag ||
    vipPromotion?.buttonJumpData?.param?.url ||
    vipPromotion?.jumpData?.param?.url ||
    "";

  return (
    item?.id === "type1149" ||
    /ad\.sports\.homepage\.banner/i.test(ptag) ||
    (
      vipPromotion?.title === "新用户首开特惠" &&
      vipPromotion?.button === "立即开通"
    )
  );
}

function clearListAdInfos(items) {
  if (!Array.isArray(items)) return 0;
  let cleared = 0;

  for (const item of items) {
    if (item && Array.isArray(item.adInfos) && item.adInfos.length > 0) {
      item.adInfos = [];
      cleared += 1;
    }

    const subList = item?.info?.list;
    if (Array.isArray(subList)) {
      for (const sub of subList) {
        if (sub && typeof sub.coinBenefitTag === "string" && sub.coinBenefitTag !== "") {
          sub.coinBenefitTag = "";
          cleared += 1;
        }
      }
    }
  }

  return cleared;
}

function findTopLevelPropObjectSpan(code, objOpen, objClose, propName) {
  let depth = 0;
  let quote = "";
  let escaped = false;

  for (let i = objOpen; i <= objClose; i++) {
    const ch = code[i];

    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === quote) {
        quote = "";
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      if (depth === 1 && ch === '"') {
        let j = i + 1;
        let strEsc = false;
        while (j <= objClose) {
          const c2 = code[j];
          if (strEsc) {
            strEsc = false;
          } else if (c2 === "\\") {
            strEsc = true;
          } else if (c2 === '"') {
            break;
          }
          j += 1;
        }
        const keyLiteral = code.slice(i + 1, j);
        i = j;
        if (keyLiteral === propName) {
          let k = j + 1;
          while (k <= objClose && /\s/.test(code[k])) k += 1;
          if (code[k] === ":") {
            k += 1;
            while (k <= objClose && /\s/.test(code[k])) k += 1;
            if (code[k] === "{") {
              let subDepth = 0;
              let subQuote = "";
              let subEsc = false;
              for (let m = k; m <= objClose; m++) {
                const cm = code[m];
                if (subQuote) {
                  if (subEsc) subEsc = false;
                  else if (cm === "\\") subEsc = true;
                  else if (cm === subQuote) subQuote = "";
                  continue;
                }
                if (cm === '"' || cm === "'") subQuote = cm;
                else if (cm === "{") subDepth += 1;
                else if (cm === "}") {
                  subDepth -= 1;
                  if (subDepth === 0) return [k, m];
                }
              }
            }
          }
        }
        continue;
      }
      quote = ch;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
    }
  }

  return null;
}

/*
 * 体育会员页 H5 (film.video.qq.com/x/sports-vip-channel/) 无损净化：
 * 1. 仅将 window.__INITIAL_PINIA_DATA__ 内 module_popup_page 的 itemDataLists 原地置空为 {"itemDatas":[]}，
 *    绝不删减 moduleList 数组长度或改变模块下标，彻底避免 Vue 3 SSR 水合错位导致顶部焦点图重复渲染两遍；
 * 2. 在 </head> 前注入轻量样式，兜底屏蔽拍脸弹窗及底部「开通会员得球票」常驻上滑条（同时保留点进「查看全部礼品 >」时的抽屉正常交互）。
 */
function cleanVipChannelHtml(html) {
  if (typeof html !== "string" || !html) return html;
  let out = html;

  const piniaMarker = "window.__INITIAL_PINIA_DATA__";
  const piniaStart = out.indexOf(piniaMarker);

  if (piniaStart !== -1) {
    const scriptEnd = out.indexOf("</script>", piniaStart);
    const sliceEnd = scriptEnd !== -1 ? scriptEnd : out.length;
    const piniaCode = out.slice(piniaStart, sliceEnd);

    const spans = [];
    const stack = [];
    let quote = "";
    let escaped = false;

    for (let i = 0; i < piniaCode.length; i++) {
      const ch = piniaCode[i];

      if (quote) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === quote) {
          quote = "";
        }
        continue;
      }

      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === "{") {
        stack.push(i);
      } else if (ch === "}") {
        if (stack.length > 0) {
          spans.push([stack.pop(), i]);
        }
      }
    }

    const replacements = [];

    for (const [openIdx, closeIdx] of spans) {
      const objText = piniaCode.slice(openIdx, closeIdx + 1);
      if (
        !objText.includes('"moduleType":"module_popup_page"') ||
        !objText.includes('"moduleId"') ||
        !objText.includes('"itemDataLists"')
      ) {
        continue;
      }

      const wrapsRecorded = replacements.some(
        (r) => r.start >= openIdx && r.end <= closeIdx
      );
      if (wrapsRecorded) continue;

      const valSpan = findTopLevelPropObjectSpan(
        piniaCode,
        openIdx,
        closeIdx,
        "itemDataLists"
      );
      if (!valSpan) continue;

      replacements.push({
        start: valSpan[0],
        end: valSpan[1],
        text: '{"itemDatas":[]}'
      });
    }

    if (replacements.length > 0) {
      replacements.sort((a, b) => b.start - a.start);
      let updatedPinia = piniaCode;
      for (const r of replacements) {
        updatedPinia =
          updatedPinia.slice(0, r.start) +
          r.text +
          updatedPinia.slice(r.end + 1);
      }
      out = out.slice(0, piniaStart) + updatedPinia + out.slice(sliceEnd);
    }
  }

  if (!out.includes('id="txsports-vip-clean"')) {
    const styleTag =
      '<style id="txsports-vip-clean">' +
      ".ad-mask,.pop-ad{display:none!important;pointer-events:none!important;}" +
      ".pop-mall>.handle{visibility:hidden!important;opacity:0!important;pointer-events:none!important;}" +
      ".pop-mall__mask+.pop-mall>.handle{visibility:visible!important;opacity:1!important;pointer-events:auto!important;}" +
      "#app .page-main{padding-bottom:.4rem!important;}" +
      "</style>";

    if (/<\/head>/i.test(out)) {
      out = out.replace(/<\/head>/i, `${styleTag}</head>`);
    } else {
      out = styleTag + out;
    }
  }

  console.log("TencentSportsAdBlock: VIP channel HTML cleaned safely.");
  return out;
}

try {
  if (/^https?:\/\/film\.video\.qq\.com\/x\/sports-vip-channel\//.test(url)) {
    $done({
      body: cleanVipChannelHtml(body)
    });
  } else {
    const obj = JSON.parse(body);
    const data = obj?.data;
    let removed = 0;

    /*
     * 1. 启动配置 init/config：控制底部菜单栏正中间「会员」Tab
     *    - remove (0): isAble = "0"，彻底移除底部会员栏（底栏精简为 4 栏）
     *    - clean_icon (1): 保留底部会员栏，锁死 iconUrl / darkIconUrl / title 为空以使用默认简洁线条图标
     */
    if (/^https?:\/\/app\.sports\.qq\.com\/init\/config(?:\?|$)/.test(url)) {
      if (data?.middleIcon && typeof data.middleIcon === "object") {
        if (VIP_TAB_MODE === "remove") {
          if (String(data.middleIcon.isAble) !== "0") {
            data.middleIcon.isAble = "0";
            removed += 1;
          }
          data.middleIcon.iconUrl = "";
          data.middleIcon.darkIconUrl = "";
          data.middleIcon.title = "";
        } else if (VIP_TAB_MODE === "clean_icon") {
          if (
            data.middleIcon.iconUrl ||
            data.middleIcon.darkIconUrl ||
            data.middleIcon.title
          ) {
            removed += 1;
          }
          data.middleIcon.iconUrl = "";
          data.middleIcon.darkIconUrl = "";
          data.middleIcon.title = "";
        }
      }
    }

    /*
     * 2. 首页顶栏配置 feeds/home：
     *    - 移除右上角金币入口 coinIcon（及同位置游戏入口兜底 gameIcon）
     *    - 清空顶部搜索框滚动热搜词 hotWords
     */
    else if (/^https?:\/\/app\.sports\.qq\.com\/feeds\/home(?:\?|$)/.test(url)) {
      if (data && typeof data === "object") {
        if (Object.prototype.hasOwnProperty.call(data, "coinIcon")) {
          delete data.coinIcon;
          removed += 1;
        }

        if (Object.prototype.hasOwnProperty.call(data, "gameIcon")) {
          delete data.gameIcon;
          removed += 1;
        }

        if (Array.isArray(data.hotWords) && data.hotWords.length > 0) {
          data.hotWords = [];
          removed += 1;
        }
      }
    }

    /*
     * 3. 个人中心 user/homePageV2：
     *    - 固定移除：我的金币 (816/coinV2)、游戏中心 (810/gameBox)、中部轮播广告 (804/adBannerEntrance)
     *    - 固定保留：彩经中心 (808/lottery) 及四宫格常用功能
     *    - 可选控制：推荐服务 (817/recommendV2) -> 0=保留 / 1=去除体育商城 / 2=全部去除
     */
    else if (/^https?:\/\/app\.sports\.qq\.com\/user\/homePageV2(?:\?|$)/.test(url)) {
      if (data && Array.isArray(data.moduleList)) {
        const nextModules = [];

        for (const mod of data.moduleList) {
          const modType = Number(mod?.moduleType);
          const enName = String(mod?.enName || "");

          const isAlwaysDrop =
            modType === 816 ||
            enName === "coinV2" ||
            modType === 810 ||
            enName === "gameBox" ||
            modType === 804 ||
            enName === "adBannerEntrance";

          if (isAlwaysDrop) {
            removed += 1;
            continue;
          }

          const isRecommendService =
            modType === 817 || enName === "recommendV2";

          if (isRecommendService) {
            if (REC_SERVICE_MODE === "remove_all") {
              removed += 1;
              continue;
            }

            if (
              REC_SERVICE_MODE === "no_mall" &&
              Array.isArray(mod?.info?.list)
            ) {
              const beforeLen = mod.info.list.length;
              mod.info.list = mod.info.list.filter(
                (item) =>
                  item?.type !== "sportsMall" && item?.name !== "体育商城"
              );
              removed += beforeLen - mod.info.list.length;

              if (mod.info.list.length === 0) {
                continue;
              }
            }
          }

          nextModules.push(mod);
        }

        data.moduleList = nextModules;
      }

      if (data?.popWindow && Object.keys(data.popWindow).length > 0) {
        data.popWindow = {};
        removed += 1;
      }

      if (data?.user?.vipAd) {
        data.user.vipAd = null;
        removed += 1;
      }
    }

    /*
     * 4. 首页信息流、赛后统计与赛事横幅（保留原有全部去广告与热门赛程卡片）
     */
    else if (
      /^https?:\/\/app\.sports\.qq\.com\/(?:feeds\/list|m\/matchAfter\/stats|match\/adBanner)(?:\?|$)/.test(
        url
      )
    ) {
      if (Array.isArray(data?.list)) {
        data.list = data.list.filter((item) => {
          if (!isFeedAd(item)) return true;
          removed += 1;
          return false;
        });
        removed += clearListAdInfos(data.list);
      }

      if (data && Object.prototype.hasOwnProperty.call(data, "adList")) {
        data.adList = "";
      }

      /*
       * 首页置顶会员推广：
       * type1149 / 新用户首开特惠 / 立即开通
       *
       * 保留 hot_my_schedule、type1142 等正常赛事和快讯模块。
       */
      if (Array.isArray(data?.topItem)) {
        const beforeCount = data.topItem.length;

        data.topItem = data.topItem.filter(
          (item) => !isHomeVipPromotion(item)
        );

        removed += beforeCount - data.topItem.length;
        removed += clearListAdInfos(data.topItem);
      }

      if (Array.isArray(data?.stats)) {
        data.stats = data.stats.filter((item) => {
          const isMatchAd =
            item &&
            (
              item.text === "广告" ||
              String(item.type) === "41" ||
              typeof item.ad?.adListPB === "string" ||
              item.ad?.adListPB
            );

          if (!isMatchAd) return true;

          removed += 1;
          return false;
        });
      }

      if (data && Object.prototype.hasOwnProperty.call(data, "iconAd")) {
        data.iconAd = {};
      }

      if (data && Object.prototype.hasOwnProperty.call(data, "topWidget")) {
        data.topWidget = {};
      }
    } else if (
      /^https?:\/\/shequ\.sports\.qq\.com\/topic\/detail(?:\?|$)/.test(url)
    ) {
      if (typeof data?.adListPB === "string" && data.adListPB.length > 0) {
        data.adListPB = "";
        removed += 1;
      }

      if (Array.isArray(data?.adList) && data.adList.length > 0) {
        data.adList = [];
        removed += 1;
      }

      if (Array.isArray(data?.adInfos) && data.adInfos.length > 0) {
        data.adInfos = [];
        removed += 1;
      }
    }

    console.log(
      `TencentSportsAdBlock [vip_tab=${VIP_TAB_MODE}, rec_service=${REC_SERVICE_MODE}]: updated ${removed} item(s).`
    );

    $done({
      body: JSON.stringify(obj)
    });
  }
} catch (error) {
  console.log(`TencentSportsAdBlock error: ${error}`);
  $done({});
}
