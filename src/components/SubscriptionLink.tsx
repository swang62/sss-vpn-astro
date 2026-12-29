import { type ReactNode, useState } from "react";
import CopyField from "@/components/CopyField";
import { Button } from "@/components/ui/button";

const clients = [
  { label: "Hiddify", path: "/#" },
  { label: "ShadowRocket/V2Ray", path: "/sub64/#" },
  { label: "Xray", path: "/xray/#" },
  { label: "Clash Meta", path: "/clashmeta/#" },
];

type Props = {
  setupLink?: string;
  renderQrCode?: (link: string) => ReactNode;
};

export default function SubscriptionLink({ setupLink, renderQrCode }: Props) {
  const [selected, setSelected] = useState(clients[0]);
  const link = setupLink?.replace("/#", selected.path);

  return (
    <>
      <CopyField value={link} label={`${selected.label} subscription link`} />
      <div className="flex flex-wrap gap-1.5">
        {clients.map((client) => (
          <Button
            key={client.label}
            type="button"
            size="sm"
            variant={selected === client ? "default" : "outline"}
            aria-pressed={selected === client}
            onClick={() => setSelected(client)}
            className="px-2 text-xs"
          >
            {client.label}
          </Button>
        ))}
      </div>
      {link && renderQrCode?.(link)}
    </>
  );
}
