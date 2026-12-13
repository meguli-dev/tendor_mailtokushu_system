-- 同じ会社としてまとめたとき、まとめられた側に行き先を残す（行は消さない）
ALTER TABLE dp_orgs ADD COLUMN merged_into INTEGER;
