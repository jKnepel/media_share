import { useState, useRef, DragEvent, ChangeEvent } from "react";
import { useIntl } from "react-intl";
import { uploadFiles, UploadedFile } from "../lib/api";
import { formatBytes } from "../lib/format";

interface Props {
  onSuccess: (files: UploadedFile[]) => void;
}

type UploadState =
  | { status: "idle" }
  | { status: "dragging" }
  | { status: "uploading"; progress: number }
  | { status: "done"; files: UploadedFile[] }
  | { status: "error"; message: string };

export function UploadZone({ onSuccess }: Props) {
  const intl = useIntl();
  const [state, setState] = useState<UploadState>({ status: "idle" });
  const inputRef = useRef<HTMLInputElement>(null);

  async function handleFiles(files: File[]) {
    if (!files.length) return;
    setState({ status: "uploading", progress: 0 });
    try {
      const uploaded = await uploadFiles(files, (pct) =>
        setState({ status: "uploading", progress: pct })
      );
      setState({ status: "done", files: uploaded });
      onSuccess(uploaded);
    } catch (e) {
      setState({
        status: "error",
        message: e instanceof Error ? e.message : intl.formatMessage({ id: "errors.uploadFailed" }),
      });
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setState({ status: "idle" });
    handleFiles(Array.from(e.dataTransfer.files));
  }

  function onInputChange(e: ChangeEvent<HTMLInputElement>) {
    handleFiles(Array.from(e.target.files ?? []));
    e.target.value = "";
  }

  const isDragging = state.status === "dragging";
  const isUploading = state.status === "uploading";

  return (
    <div
      className={`
        w-full rounded-xl border-2 px-8 py-12 flex items-center justify-center text-center min-h-48 transition-colors
        ${isUploading ? "cursor-default border-solid" : "cursor-pointer border-dashed"}
        ${isDragging || isUploading ? "border-(--color-bg-3)" : "border-(--color-border-hi)"}
        ${isDragging ? "bg-(--color-bg-2)" : "bg-(--color-bg)"}
      `}
      onDragOver={(e) => {
        e.preventDefault();
        setState({ status: "dragging" });
      }}
      onDragLeave={() => setState({ status: "idle" })}
      onDrop={onDrop}
      onClick={() => !isUploading && inputRef.current?.click()}
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        accept="image/*,video/*"
        className="hidden"
        onChange={onInputChange}
      />

      {(state.status === "idle" || state.status === "dragging") && (
        <div className="flex flex-col items-center gap-2">
          <p className="text-base font-semibold">
            {intl.formatMessage({ id: isDragging ? "upload.release" : "upload.dropFiles" })}
          </p>
          <p className="text-xs text-(--color-text) font-mono">
            {intl.formatMessage({ id: "upload.browseHint" })}
          </p>
        </div>
      )}

      {state.status === "uploading" && (
        <div className="flex flex-col items-center gap-3 w-60">
          <div className="w-full h-1 rounded-full overflow-hidden bg-(--color-bg-3)">
            <div
              className="h-full rounded-full transition-all duration-200 bg-(--color-accent)"
              style={{ width: `${state.progress}%` }}
            />
          </div>
          <p className="text-base font-semibold">{state.progress}%</p>
        </div>
      )}

      {state.status === "done" && (
        <div className="flex flex-col items-center gap-3 w-full max-w-sm">
          <p className="text-base font-semibold">
            {intl.formatMessage({ id: "upload.filesUploaded" }, { count: state.files.length })}
          </p>

          <ul className="w-full flex flex-col gap-1">
            {state.files.map((f) => (
              <li
                key={f.savedAs}
                className="flex justify-between gap-4 text-xs px-3 py-1.5 rounded bg-(--color-bg-3) font-mono"
              >
                <span className="truncate text-(--color-text-dim)">
                  {f.originalName}
                </span>
                <span className="shrink-0 text-(--color-text-dim)">
                  {formatBytes(f.size)}
                </span>
              </li>
            ))}
          </ul>

          <button
            onClick={(e) => {
              e.stopPropagation();
              setState({ status: "idle" });
            }}
            className="text-xs px-3 py-1.5 rounded border border-(--color-border-hi) text-(--color-text) hover:text-(--color-text) transition-colors mt-1"
          >
            {intl.formatMessage({ id: "upload.more" })}
          </button>
        </div>
      )}

      {state.status === "error" && (
        <div className="flex flex-col items-center gap-3">
          <div className="text-2xl text-(--color-danger)">
            {intl.formatMessage({ id: "upload.uploadFailed" })}
          </div>
          <p className="text-base font-semibold text-(--color-danger)">
            {state.message}
          </p>
          <button
            onClick={(e) => {
              e.stopPropagation();
              setState({ status: "idle" });
            }}
            className="text-xs px-3 py-1.5 rounded border border-(--color-border-hi) text-(--color-text) hover:text-(--color-text) transition-colors"
          >
            {intl.formatMessage({ id: "common.tryAgain" })}
          </button>
        </div>
      )}
    </div>
  );
}
