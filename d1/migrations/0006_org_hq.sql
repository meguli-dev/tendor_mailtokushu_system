-- 本部（フランチャイズ本部）を、会社の上の段として持つ：本部（ある場合だけ）→ 会社 → 店舗
-- これまでは会社に「本部名」の文字（hq_name）が付いているだけだった。行は消さない・書き換えない（足すだけ）
ALTER TABLE dp_orgs ADD COLUMN parent_id INTEGER;                       -- 本部（dp_orgs.id）。本部の下に本部は置かない
ALTER TABLE dp_orgs ADD COLUMN is_hq INTEGER NOT NULL DEFAULT 0;        -- 1 = 本部
ALTER TABLE dp_companies ADD COLUMN hq_dismissed INTEGER NOT NULL DEFAULT 0;  -- 「本部の候補」に答えた（まとめた／ちがう）
CREATE INDEX IF NOT EXISTS dp_orgs_parent_idx ON dp_orgs (parent_id);

-- 今ある本部名から本部を作る。同じ名前の会社がすでにあれば、その会社を本部にする
UPDATE dp_orgs SET is_hq = 1 WHERE id IN (
  SELECT min(o.id) FROM dp_orgs o WHERE o.merged_into IS NULL
    AND o.name IN (SELECT hq_name FROM dp_orgs WHERE hq_name IS NOT NULL AND hq_name <> '' AND merged_into IS NULL)
  GROUP BY o.name);
INSERT INTO dp_orgs (name, seed_key, is_hq)
  SELECT DISTINCT h.hq_name, 'hq:' || h.hq_name, 1 FROM dp_orgs h
  WHERE h.hq_name IS NOT NULL AND h.hq_name <> '' AND h.merged_into IS NULL
    AND NOT EXISTS (SELECT 1 FROM dp_orgs o WHERE o.name = h.hq_name AND o.is_hq = 1);
UPDATE dp_orgs SET parent_id = (SELECT min(p.id) FROM dp_orgs p WHERE p.is_hq = 1 AND p.name = dp_orgs.hq_name)
  WHERE hq_name IS NOT NULL AND hq_name <> '' AND merged_into IS NULL AND is_hq = 0;
