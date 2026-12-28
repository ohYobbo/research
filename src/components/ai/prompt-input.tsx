"use client";

import { memo, useEffect, useState } from "react";
import { FileText, FolderPlus, X } from "lucide-react";
import GlassSurface from "@/components/ui/GlassSurface/GlassSurface";
import { Spinner } from "@/components/ui/spinner";
import { useComposerInbox } from "@/components/layout/composer-inbox-context";
import { AttachMenu } from "./attach-menu";

/** 本会话附件 chip 的状态项（数据由父层 AiInteraction 持有）。 */
export interface AttachmentItem {
  id: string;
  name: string;
  status: "uploading" | "ready" | "error";
  error?: string;
}

export interface PromptInputProps {
  onSubmit: (value: string) => void;
  disabled?: boolean;
  /** 正在回答中：此时右侧按钮由「提交 ↑」切换为「停止 ■」，点击调用 onStop */
  streaming?: boolean;
  /** 停止当前回答（仅 streaming 时按钮可点） */
  onStop?: () => void;
  placeholder?: string;
  /** 本会话附件列表（传入即在左侧渲染「+」按钮与上方 chips） */
  attachments?: AttachmentItem[];
  /** 「+」选定文件回调（父层负责上传/暂存/绑定） */
  onAttach?: (file: File) => void;
  /** 移除某个附件回调 */
  onRemoveAttachment?: (id: string) => void;
  /** 把某个就绪附件升格进全局文档库（仅 ready 项显示入口） */
  onSaveToLibrary?: (id: string) => void;
}

// memo：流式期间父层每 token 重渲染，输入框 props 全部引用稳定（回调均为 useCallback），
// memo 让 GlassSurface 的 SVG 位移滤镜树不陪跑，每 token 工作面收敛到答案块。
export const PromptInput = memo(function PromptInput({
  onSubmit,
  disabled = false,
  streaming = false,
  onStop,
  placeholder = "输入你的问题……",
  attachments,
  onAttach,
  onRemoveAttachment,
  onSaveToLibrary,
}: PromptInputProps) {
  const [value, setValue] = useState("");
  const canSubmit = value.trim().length > 0 && !disabled;

  // 外部（当前是侧栏热榜抽屉）投进来的文字：**追加**而不是覆盖——用户可能正打着字，
  // 替换掉未提交的输入是不可接受的。且只填不发，由用户自己按提交。
  // 分隔符用空格而非换行：这里是单行 <input>，`\n` 会被浏览器吞掉、两段直接粘在一起。
  const inbox = useComposerInbox();
  useEffect(() => {
    if (!inbox) return;
    inbox.register((text) => {
      setValue((prev) => (prev.trim() ? `${prev.trimEnd()} ${text}` : text));
    });
    return () => inbox.register(null);
  }, [inbox]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    onSubmit(value.trim());
    setValue("");
  }

  return (
    // 玻璃药丸：外层 div 画淡描边 + 柔和投影（白色磨砂在纯白底上不可见，需描边/投影才看得清轮廓）；
    // 内层 GlassSurface 提供磨砂底色与折射。对话时输入框 sticky 悬浮，下方滚动的答案会被玻璃模糊。
    <form onSubmit={handleSubmit} className="w-full">
      {attachments && attachments.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-2">
          {attachments.map((a) => (
            <span
              key={a.id}
              className="group inline-flex max-w-52 items-center gap-1.5 rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-xs"
            >
              <FileText size={13} className="shrink-0 text-steel" />
              <span className="min-w-0 truncate text-charcoal" title={a.name}>
                {a.name}
              </span>
              {a.status === "uploading" && <Spinner size={12} />}
              {a.status === "error" && (
                <span className="shrink-0 text-danger" title={a.error}>
                  失败
                </span>
              )}
              {a.status === "ready" && onSaveToLibrary && (
                <button
                  type="button"
                  onClick={() => onSaveToLibrary(a.id)}
                  aria-label={`存入文档库 ${a.name}`}
                  title="存入文档库（长期可检索）"
                  className="flex size-4 shrink-0 items-center justify-center rounded text-steel transition-colors hover:text-ink"
                >
                  <FolderPlus size={12} />
                </button>
              )}
              {onRemoveAttachment && (
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(a.id)}
                  aria-label={`移除 ${a.name}`}
                  className="flex size-4 shrink-0 items-center justify-center rounded text-steel transition-colors hover:text-ink"
                >
                  <X size={12} />
                </button>
              )}
            </span>
          ))}
        </div>
      )}
      <div className="rounded-full border border-hairline shadow-sm">
        <GlassSurface
          width="100%"
          height={56}
          borderRadius={28}
          // iOS 26 Liquid Glass（物理折射，见 GlassSurface/liquid-glass.ts）：
          //  - glassThickness / ior：折射强度；细药丸上 ior 别太大，否则边缘过弯发乱
          //  - bezelWidth：倒角带宽（会被 borderRadius-1 夹）；越大折射环越宽
          //  - specularOpacity / specularSaturation：包边高光强度 / 饱和（纯黑白 UI 用 sat=1）
          //  - tintOpacity：极淡奶白底，压一点背后杂色
          glassThickness={22}
          bezelWidth={16}
          ior={1.45}
          specularOpacity={0.55}
          specularSaturation={1}
          tintOpacity={0.06}
          className="w-full"
        >
          <div className="flex w-full items-center gap-1.5 pl-1.5 pr-2.5">
            {onAttach && <AttachMenu disabled={disabled} onPickFile={onAttach} />}
            <input
              type="text"
              value={value}
              disabled={disabled}
              placeholder={placeholder}
              onChange={(e) => setValue(e.target.value)}
              className="min-w-0 flex-1 bg-transparent px-1 text-base text-ink outline-none placeholder:text-placeholder disabled:opacity-60"
            />
            {streaming ? (
              // 回答中：停止按钮（深色圆内一枚浅色小方块，符合纯黑白基调）
              <button
                type="button"
                aria-label="停止"
                onClick={onStop}
                className="pressable hit-44 relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ink text-canvas transition-opacity hover:opacity-90"
              >
                <span aria-hidden className="size-2.5 rounded-sm bg-canvas" />
              </button>
            ) : (
              <button
                type="submit"
                aria-label="提交"
                disabled={!canSubmit}
                className="pressable hit-44 relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ink text-canvas transition-colors disabled:bg-hairline disabled:text-placeholder"
              >
                <span aria-hidden className="text-lg leading-none">↑</span>
              </button>
            )}
          </div>
        </GlassSurface>
      </div>
    </form>
  );
});
