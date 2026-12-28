-- 文档 RAG：原文件对象存储（Private bucket + 按用户隔离的 RLS）
-- 路径约定：对象 name 形如 {user_id}/{document_id}.{ext}，首层文件夹 = user_id。
-- documents.storage_path 存这个 name；上传接口必须按此约定写路径，RLS 才能按 user 隔离。
-- 应用方式：Supabase 控制台 SQL Editor 执行（storage.objects 默认已开 RLS，仅加策略）。

-- 1. 私有 bucket
insert into storage.buckets (id, name, public)
values ('documents', 'documents', false)
on conflict (id) do nothing;

-- 2. RLS 策略：登录用户只能读/写/删自己 user_id 文件夹下的对象
drop policy if exists documents_storage_read_own on storage.objects;
create policy documents_storage_read_own
  on storage.objects for select to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists documents_storage_insert_own on storage.objects;
create policy documents_storage_insert_own
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists documents_storage_delete_own on storage.objects;
create policy documents_storage_delete_own
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
