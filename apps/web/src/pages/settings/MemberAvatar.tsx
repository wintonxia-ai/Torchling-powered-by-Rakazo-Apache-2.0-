import { useState } from "react";
export function MemberAvatar({ name, image }: { name: string; image: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span
      className="inline-flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-body-sm"
      aria-hidden="true"
    >
      {image && failed !== image ? (
        <img
          alt=""
          className="size-full object-cover"
          src={image}
          referrerPolicy="no-referrer"
          onError={() => setFailed(image)}
        />
      ) : (
        Array.from(name.trim())[0]
      )}
    </span>
  );
}
