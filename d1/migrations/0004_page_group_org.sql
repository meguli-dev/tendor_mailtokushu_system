-- 専用ページのグループが、どの会社のものか（見せる会員が0件でも会社の店舗を出せるように覚えておく）
ALTER TABLE dp_companies ADD COLUMN org_id INTEGER;
