import type { DayActivity, DayProvider, DayProviderContext } from "./day-activity-types";
import { githubProvider } from "./github.ts";
import { immichProvider } from "./immich.ts";

// The Providers the journal can pull a Day's Activity from. Tests build their own
// registry and register fake adapters; the app uses `dayProviders` below.
export function createProviderRegistry(initial: DayProvider[]) {
  const providers: DayProvider[] = [];

  function register(provider: DayProvider) {
    if (providers.some((existing) => existing.id === provider.id)) throw new Error(`Provider ${provider.id} is already registered.`);
    providers.push(provider);
    return () => {
      const index = providers.indexOf(provider);
      if (index >= 0) providers.splice(index, 1);
    };
  }

  // Every requested, configured Provider's Activity for the Day, in registration order. A
  // Provider that fails is named in `unavailable` and does not hide the others.
  async function activitiesForDate(date: string, context: DayProviderContext, requested?: readonly string[]) {
    const configured = providers.filter((provider) => (!requested || requested.includes(provider.id)) && provider.configured());
    const settled = await Promise.allSettled(configured.map((provider) => provider.activityForDate(date, context)));
    return {
      activities: settled.flatMap((result): DayActivity[] => result.status === "fulfilled" ? [result.value] : []),
      unavailable: settled.flatMap((result, index) => result.status === "rejected" ? [configured[index].id] : []),
    };
  }

  initial.forEach(register);
  return { register, activitiesForDate, ids: () => providers.map((provider) => provider.id) };
}

export const dayProviders = createProviderRegistry([immichProvider, githubProvider]);

export const activitiesForDate = dayProviders.activitiesForDate;
