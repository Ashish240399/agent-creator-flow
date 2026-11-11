import "server-only";

import { Db, MongoClient } from "mongodb";
import { requireEnvironment } from "@/lib/server/errors";

type MongoCache = typeof globalThis & {
  __agentCreatorMongoClient?: Promise<MongoClient>;
};

const globalMongo = globalThis as MongoCache;

export async function getDatabase(): Promise<Db> {
  const uri = requireEnvironment("MONGODB_URI");
  const databaseName = process.env.MONGODB_DB?.trim() || "agent_creator_flow";

  if (!globalMongo.__agentCreatorMongoClient) {
    const client = new MongoClient(uri, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 8_000,
    });
    globalMongo.__agentCreatorMongoClient = client.connect().catch((error: unknown) => {
      globalMongo.__agentCreatorMongoClient = undefined;
      throw error;
    });
  }

  return (await globalMongo.__agentCreatorMongoClient).db(databaseName);
}
