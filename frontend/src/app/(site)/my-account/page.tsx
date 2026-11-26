import { Dashboard } from "@/components/account/Dashboard";
import { PageSchema } from "@/components/PageSchema";

export default function MyAccountPage() {
  return (
    <>
      <PageSchema
        path="/my-account"
        name="My account"
        description="Log in or create your Bhumi Blend Organics account to see your orders, addresses and details."
        crumbs={[{ name: "My account", path: "/my-account" }]}
      />
      <Dashboard />
    </>
  );
}
