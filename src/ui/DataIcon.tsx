import { useState } from "react";

/** 图片资源失败时回退到名称首字，避免空白图标挡住数据。 */
export function DataIcon({ name, iconUrl, className = "data-icon" }: { name: string; iconUrl: string | null | undefined; className?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={`${className} ${iconUrl && !failed ? "has-image" : "icon-placeholder"}`} aria-hidden="true">
      {iconUrl && !failed
        ? <img src={iconUrl} alt="" onError={() => setFailed(true)} />
        : <span>{name.trim().slice(0, 1) || "?"}</span>}
    </span>
  );
}
