import { DetailsView } from "@/components/account/DetailsView";
import { PageSchema } from "@/components/PageSchema";

export default function AccountDetailsPage() {
  return (
    <>
      <PageSchema
        path="/my-account/account-details"
        name="Account details"
        description="Update your Bhumi Blend Organics account details and password."
        crumbs={[
          { name: "My account", path: "/my-account" },
          { name: "Account details", path: "/my-account/account-details" },
        ]}
      />
      <DetailsView />
    </>
  );
}
