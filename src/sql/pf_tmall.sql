-- 平台后台 · 天猫（diantoushi.free_analysis_brand_v2，生意参谋品牌榜，品牌 × 日，退前预估交易金额）。
-- 输出 6 列：dt 日期、cate 类目、brand 品牌、gmv 金额、qty 件数、share 行业占比原始值（有的类目是百分数、有的是小数，build.py 自动判断，用来推算榜单外品牌）。
-- 这张表没有主键，同一天同一品牌可能重复入库，所以先按 日期 × 类目 × 品牌 取 MAX 去重。
-- 类目关键词在 config.ini 的 [platform] tmall_cate 里改。
SELECT dateRangeStr AS dt,
       MAX(category_name) AS cate,
       MAX(brand_name) AS brand,
       MAX(estimate_the_transaction_amount) AS gmv,
       MAX(estimate_the_transaction_number) AS qty,
       MAX(industry_proportion) AS share
FROM diantoushi.free_analysis_brand_v2
WHERE dateRangeStr >= '{START_DATE}'
  AND sellerType = '天猫'
  AND dateType = 'day'
  AND category_name LIKE '%{TMALL_CATE}%'
GROUP BY dateRangeStr, category_id, brand_id
