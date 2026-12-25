import { getSessionUser } from "@/lib/auth";
import { resolveLlmProvider } from "@/lib/agent/provider";
import { GenieWorkspace } from "@/components/GenieWorkspace";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getSessionUser();
  const provider = resolveLlmProvider();

  return (
    <GenieWorkspace
      initialUser={user}
      llmConfigured={provider.configured}
      llmProviderName={
        provider.configured ? `${provider.providerName} / ${provider.modelId}` : "local-demo"
      }
      llmKeyWarning={provider.keyWarning}
    />
  );
}
