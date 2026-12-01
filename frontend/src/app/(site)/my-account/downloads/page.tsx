import { DownloadsView } from "@/components/account/DownloadsView";
import { PageSchema } from "@/components/PageSchema";

export default function DownloadsPage() {
  return (
    <>
      <PageSchema
        path="/my-account/downloads"
        name="Downloads"
        description="Your Bhumi Blend Organics downloads."
        crumbs={[
          { name: "My account", path: "/my-account" },
          { name: "Downloads", path: "/my-account/downloads" },
        ]}
      />
      <DownloadsView />
    </>
  );
}
