import { Copy } from "lucide-react";
import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { copyToClipboard } from "@/lib/utils";

export default function CopyField({
  value,
  label,
}: {
  value?: string;
  label: string;
}) {
  const input = useRef<HTMLInputElement>(null);

  return (
    <div className="flex items-center gap-2">
      <Input
        ref={input}
        value={value || "Loading..."}
        aria-label={label}
        readOnly
        className="bg-muted text-muted-foreground opacity-80"
      />
      <Button
        disabled={!value}
        onClick={() => value && copyToClipboard(value, input.current)}
      >
        <Copy className="size-4" />
        Copy
      </Button>
    </div>
  );
}
