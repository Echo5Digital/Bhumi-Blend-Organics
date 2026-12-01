import { AddressesView } from "@/components/account/AddressesView";
import { PageSchema } from "@/components/PageSchema";

export default function AddressesPage() {
  return (
    <>
      <PageSchema
        path="/my-account/addresses"
        name="Addresses"
        description="Your saved addresses for Bhumi Blend Organics orders."
        crumbs={[
          { name: "My account", path: "/my-account" },
          { name: "Addresses", path: "/my-account/addresses" },
        ]}
      />
      <AddressesView />
    </>
  );
}
