import { webTradingProfile } from "../../../utils/trading-profile";

export async function GET(_request: Request, { params }: RouteContext<"/.well-known/[association]">) {
  if (webTradingProfile() !== "public") return new Response(null, { status: 404 });
  const { association } = await params;

  if (association === "apple-app-site-association") {
    const appId = process.env.DISKARI_IOS_APP_ID;
    if (appId) return Response.json({ applinks: { apps: [], details: [{ appID: appId, paths: ["/share/*"] }] } });
  }

  if (association === "assetlinks.json") {
    const fingerprints = process.env.DISKARI_ANDROID_CERT_SHA256?.split(",").map((value) => value.trim()).filter(Boolean);
    if (fingerprints?.length) return Response.json([{
      relation: ["delegate_permission/common.handle_all_urls"],
      target: { namespace: "android_app", package_name: "com.diskari.app", sha256_cert_fingerprints: fingerprints },
    }]);
  }

  return new Response(null, { status: 404 });
}
