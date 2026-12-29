import { captureException } from "@sentry/astro";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import useSWR from "swr";

import SubscriptionLink from "@/components/SubscriptionLink";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { fetchUser } from "@/lib/api-clients";
import { getHiddifyLinks } from "@/lib/utils";

function SubscriptionQrCode({ url }: { url: string }) {
  const [qrcode, setQrcode] = useState<string>();

  useEffect(() => {
    QRCode.toDataURL(url)
      .then(setQrcode)
      .catch((error) => {
        captureException(error);
        setQrcode("");
      });
  }, [url]);

  if (qrcode === "") return <p>QR code unavailable. Copy the link above.</p>;

  return qrcode ? (
    <img
      src={qrcode}
      width={160}
      height={160}
      alt="Subscription QR code"
      className="self-center rounded-lg border border-border"
    />
  ) : (
    <div className="h-40 w-40 animate-pulse self-center rounded-lg bg-muted" />
  );
}

function AccountLinks() {
  const { data } = useSWR("fetchUser", fetchUser, {
    refreshInterval: (data) => (!data?.user?.profile?.hiddifyId ? 2000 : 0),
  });
  const user = data?.user;
  const url = user?.profile?.hiddifyId
    ? getHiddifyLinks(user.email, user.profile.hiddifyId)
    : undefined;

  return (
    <Card x-chunk="Plan links">
      <CardHeader>
        <div className="flex items-center gap-2">
          {/*<Link2 className="size-5 text-primary" />*/}
          <CardTitle className="translate-y-px font-heading">
            Useful links
          </CardTitle>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-muted-foreground text-sm leading-relaxed">
          Select your client, then copy the link or scan the QR code.{" "}
          <a
            href="/dashboard/install"
            className="font-medium text-primary-link underline underline-offset-2"
          >
            Installation guide
          </a>
        </p>

        <SubscriptionLink
          setupLink={url}
          renderQrCode={(link) => <SubscriptionQrCode key={link} url={link} />}
        />
      </CardContent>
    </Card>
  );
}

export default AccountLinks;
