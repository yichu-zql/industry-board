-- 平台后台 · 抖音（spider.dy_dylp_industry_trends_brand_d，罗盘策略品牌榜，品牌 × 日，测算成交金额）。
-- 输出 6 列：dt 日期、cate 类目、brand 品牌、gmv 金额、qty 件数、share 行业占比。
-- 抖音这张表只有「成交件数指数」，没有真实件数，所以 qty 留空；也没有行业占比，share 留空。
-- 同一品牌同一天会出现在多个榜单（总榜/飙升榜）、多个经营类型（全部/合作/自营，后两个是「全部」的拆分）、
-- 多个罗盘账号里，金额都是这个品牌当天的数，所以按 日期 × 类目 × 品牌 取最大值（即「全部」），不重复相加。
-- 类目关键词在 config.ini 的 [platform] douyin_cate 里改。
SELECT dt,
       MAX(cate_name) AS cate,
       MAX(brand_name) AS brand,
       MAX(calculation_deal_amt) AS gmv,
       NULL AS qty,
       NULL AS share
FROM spider.dy_dylp_industry_trends_brand_d
WHERE dt >= '{START_DATE}'
  AND cate_name LIKE '%{DOUYIN_CATE}%'
GROUP BY dt, cate_id, brand_id
