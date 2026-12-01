/*
 * ============================================================
 * 动卡空间开屏广告拦截
 * Loon / Surge / Egern Response Script（本仓镜像 + 16p 尺寸）
 * ============================================================
 *
 * 当前抓包确认：
 * 广告图片 CDN：
 * ump.szcdn.creditcard.ecitic.com/ump/img/
 *
 * 开屏/营销素材：
 * 750 × 1330（主）
 * 另覆盖 iPhone 16 Pro：约 1206×2622（16p）
 *
 * 支持：
 * JPEG / PNG / WebP / GIF
 *
 * 如果以后广告尺寸改变，只需要修改下面 4 个参数。
 * ============================================================
 */


/* ============================================================
 * 【广告尺寸判断参数】
 *
 * 当前已确认素材：
 * 750 × 1330
 *
 * 高宽比：
 * 1330 ÷ 750 ≈ 1.773
 *
 * 为了防止尺寸稍微变化后失效，
 * 不完全写死 750×1330，而是使用较窄范围。
 * ============================================================
 */

// 多档尺寸：750×1330（常见素材）+ iPhone 16 Pro（1206×2622）
const AD_SIZE_RANGES = [
  // 已确认：750 × 1330（ratio ≈ 1.773）
  { minW: 700, maxW: 800, minH: 1250, maxH: 1400, minR: 1.65, maxR: 1.90 },
  // iPhone 16 Pro：约 1206 × 2622（ratio ≈ 2.174）
  { minW: 1150, maxW: 1280, minH: 2500, maxH: 2750, minR: 2.00, maxR: 2.30 },
];


/* ============================================================
 * 以下代码一般不用修改
 * ============================================================
 */

function getBytes() {

    let body = null;

    if (
        typeof $response.bodyBytes !== "undefined" &&
        $response.bodyBytes
    ) {
        body = $response.bodyBytes;

    } else if (
        typeof $response.body !== "undefined"
    ) {
        body = $response.body;
    }

    if (!body) {
        return null;
    }

    if (body instanceof Uint8Array) {
        return body;
    }

    if (body instanceof ArrayBuffer) {
        return new Uint8Array(body);
    }

    if (ArrayBuffer.isView(body)) {
        return new Uint8Array(
            body.buffer,
            body.byteOffset,
            body.byteLength
        );
    }

    if (Array.isArray(body)) {
        return new Uint8Array(body);
    }

    return null;
}


/* ============================
 * JPEG
 * ============================
 */

function getJpegSize(b) {

    if (
        !b ||
        b.length < 10 ||
        b[0] !== 0xFF ||
        b[1] !== 0xD8
    ) {
        return null;
    }

    let i = 2;

    while (i + 9 < b.length) {

        if (b[i] !== 0xFF) {
            i++;
            continue;
        }

        const marker = b[i + 1];

        i += 2;

        if (
            marker === 0xD8 ||
            marker === 0xD9 ||
            marker === 0x01 ||
            (
                marker >= 0xD0 &&
                marker <= 0xD7
            )
        ) {
            continue;
        }

        if (i + 1 >= b.length) {
            break;
        }

        const len =
            (b[i] << 8) |
            b[i + 1];

        if (
            len < 2 ||
            i + len > b.length
        ) {
            break;
        }

        if (
            marker === 0xC0 ||
            marker === 0xC1 ||
            marker === 0xC2 ||
            marker === 0xC3 ||
            marker === 0xC5 ||
            marker === 0xC6 ||
            marker === 0xC7 ||
            marker === 0xC9 ||
            marker === 0xCA ||
            marker === 0xCB ||
            marker === 0xCD ||
            marker === 0xCE ||
            marker === 0xCF
        ) {

            return {
                format: "JPEG",

                width:
                    (b[i + 5] << 8) |
                    b[i + 6],

                height:
                    (b[i + 3] << 8) |
                    b[i + 4]
            };
        }

        i += len;
    }

    return null;
}


/* ============================
 * PNG
 * ============================
 */

function getPngSize(b) {

    if (
        !b ||
        b.length < 24
    ) {
        return null;
    }

    if (
        b[0] !== 0x89 ||
        b[1] !== 0x50 ||
        b[2] !== 0x4E ||
        b[3] !== 0x47 ||
        b[4] !== 0x0D ||
        b[5] !== 0x0A ||
        b[6] !== 0x1A ||
        b[7] !== 0x0A
    ) {
        return null;
    }

    const width =
        (
            b[16] * 0x1000000 +
            b[17] * 0x10000 +
            b[18] * 0x100 +
            b[19]
        ) >>> 0;

    const height =
        (
            b[20] * 0x1000000 +
            b[21] * 0x10000 +
            b[22] * 0x100 +
            b[23]
        ) >>> 0;

    return {
        format: "PNG",
        width: width,
        height: height
    };
}


/* ============================
 * GIF
 * ============================
 */

function getGifSize(b) {

    if (
        !b ||
        b.length < 10
    ) {
        return null;
    }

    const isGif =
        b[0] === 0x47 &&
        b[1] === 0x49 &&
        b[2] === 0x46 &&
        b[3] === 0x38 &&
        (
            b[4] === 0x37 ||
            b[4] === 0x39
        ) &&
        b[5] === 0x61;

    if (!isGif) {
        return null;
    }

    return {
        format: "GIF",

        width:
            b[6] |
            (b[7] << 8),

        height:
            b[8] |
            (b[9] << 8)
    };
}


/* ============================
 * WebP
 * ============================
 */

function getWebpSize(b) {

    if (
        !b ||
        b.length < 30
    ) {
        return null;
    }

    if (
        b[0] !== 0x52 ||
        b[1] !== 0x49 ||
        b[2] !== 0x46 ||
        b[3] !== 0x46 ||
        b[8] !== 0x57 ||
        b[9] !== 0x45 ||
        b[10] !== 0x42 ||
        b[11] !== 0x50
    ) {
        return null;
    }

    const type = String.fromCharCode(
        b[12],
        b[13],
        b[14],
        b[15]
    );


    // VP8X
    if (
        type === "VP8X" &&
        b.length >= 30
    ) {

        return {
            format: "WebP",

            width:
                1 +
                b[24] +
                (b[25] << 8) +
                (b[26] << 16),

            height:
                1 +
                b[27] +
                (b[28] << 8) +
                (b[29] << 16)
        };
    }


    // VP8L
    if (
        type === "VP8L" &&
        b.length >= 25 &&
        b[20] === 0x2F
    ) {

        const bits =
            (
                b[21] |
                (b[22] << 8) |
                (b[23] << 16) |
                (b[24] << 24)
            ) >>> 0;

        return {
            format: "WebP",

            width:
                (bits & 0x3FFF) + 1,

            height:
                ((bits >>> 14) & 0x3FFF) + 1
        };
    }


    // VP8
    if (
        type === "VP8 " &&
        b.length >= 30 &&
        b[23] === 0x9D &&
        b[24] === 0x01 &&
        b[25] === 0x2A
    ) {

        return {
            format: "WebP",

            width:
                (
                    b[26] |
                    (b[27] << 8)
                ) & 0x3FFF,

            height:
                (
                    b[28] |
                    (b[29] << 8)
                ) & 0x3FFF
        };
    }

    return null;
}


/* ============================
 * 统一识别
 * ============================
 */

function getImageSize(b) {

    return (
        getJpegSize(b) ||
        getPngSize(b) ||
        getWebpSize(b) ||
        getGifSize(b)
    );
}


/* ============================================================
 * 开始处理
 * ============================================================
 */

const bytes = getBytes();


if (!bytes) {

    console.log(
        "[DKKJ-AD] 未取得二进制响应体 -> 放行"
    );

    $done({});

} else {

    const img = getImageSize(bytes);


    if (!img) {

        console.log(
            "[DKKJ-AD] 未识别图片格式 -> 放行"
        );

        $done({});

    } else {

        const ratio =
            img.width > 0
                ? img.height / img.width
                : 0;


        console.log(
            "[DKKJ-AD] " +
            img.format +
            " " +
            img.width +
            "x" +
            img.height +
            " ratio=" +
            ratio.toFixed(3) +
            " / " +
            bytes.length +
            " bytes"
        );


        /*
         * 当前确认广告素材：
         *
         * 750 × 1330
         *
         * 使用尺寸范围 + 高宽比双重判断
         */

        const isAd = AD_SIZE_RANGES.some((r) =>
            img.width >= r.minW &&
            img.width <= r.maxW &&
            img.height >= r.minH &&
            img.height <= r.maxH &&
            ratio >= r.minR &&
            ratio <= r.maxR
        );


        if (isAd) {

            console.log(
                "[DKKJ-AD] 命中开屏广告素材 -> 204"
            );

            $done({
                status: 204,
                headers: {},
                body: ""
            });

        } else {

            console.log(
                "[DKKJ-AD] 普通图片 -> 放行"
            );

            $done({});
        }
    }
}
