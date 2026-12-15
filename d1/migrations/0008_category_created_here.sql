-- 業務ポータルから作ったカテゴリの印（テスト中は、ここから作ったものだけ変更できるようにする）
ALTER TABLE dp_bcart_categories ADD COLUMN created_here INTEGER NOT NULL DEFAULT 0;
