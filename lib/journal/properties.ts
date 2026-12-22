import { asc } from "drizzle-orm";
import { entryProperties } from "@/lib/db/schema";
import { indexedContent } from "./entry-index";

// Front matter property names actually used somewhere in the journal.
export function usedPropertyNames() {
  return indexedContent()
    .selectDistinct({ name: entryProperties.name })
    .from(entryProperties)
    .orderBy(asc(entryProperties.name))
    .all()
    .map((row) => row.name);
}
