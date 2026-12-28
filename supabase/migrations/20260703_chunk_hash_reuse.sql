-- 嵌入复用：content_hash 从「只写不读」落地为查询键。
-- 上传时按 (user_id, content_hash) 查已有分块向量，同内容分块直接复用、不再计费嵌入
-- （重传同一文件、同一文档在会话附件与文档库各存一份等场景零嵌入费用）。
-- 应用方式：Supabase 控制台 SQL Editor 粘贴执行（本仓库无 migration 框架，手动应用）。

create index if not exists document_chunks_user_hash_idx
  on public.document_chunks (user_id, content_hash);
