import { Storage } from "@google-cloud/storage";
import { getGcpProjectId, getGcsBucketName } from "@/lib/firebase/env";

/**
 * Cloud Storage (GCS) 私有桶读写封装。
 *
 * 存放用户上传的原始文档 `{userId}/{documentId}.{ext}` 与派生文本 `{userId}/{documentId}.extract.md`。
 * 在 Cloud Run 上通过服务账号 ADC 直连同区域（asia-east1）私有桶，不对外公开访问。
 */

let cachedStorage: Storage | null = null;

function getStorage(): Storage {
  if (!cachedStorage) {
    cachedStorage = new Storage({ projectId: getGcpProjectId() });
  }
  return cachedStorage;
}

export function getDocumentsBucket() {
  return getStorage().bucket(getGcsBucketName());
}

/** 上传对象（禁止静默覆盖：precondition ifGenerationMatch=0） */
export async function uploadObject(
  objectPath: string,
  body: Buffer,
  contentType: string,
): Promise<void> {
  const file = getDocumentsBucket().file(objectPath);
  await file.save(body, {
    contentType,
    resumable: false,
    preconditionOpts: { ifGenerationMatch: 0 },
  });
}

/** 下载对象并按 UTF-8 解码为字符串；不存在或读取失败返回 null。 */
export async function downloadObjectText(objectPath: string): Promise<string | null> {
  try {
    const file = getDocumentsBucket().file(objectPath);
    const [buf] = await file.download();
    return buf.toString("utf8");
  } catch {
    return null;
  }
}

/** 批量删除对象（best-effort，单个不存在或失败不抛错阻断主流程）。 */
export async function deleteObjects(paths: readonly string[]): Promise<void> {
  if (paths.length === 0) return;
  const bucket = getDocumentsBucket();
  await Promise.allSettled(
    paths.map((p) => bucket.file(p).delete({ ignoreNotFound: true })),
  );
}

/** 仅测试用 */
export function resetGcsCacheForTest(): void {
  cachedStorage = null;
}
