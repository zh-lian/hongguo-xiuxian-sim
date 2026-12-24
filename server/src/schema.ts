import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const saves = sqliteTable("saves", {
  id: integer("id").primaryKey(),
  stateJson: text("state_json").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const storyLog = sqliteTable("story_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  turn: integer("turn").notNull(),
  choice: text("choice").notNull(),
  story: text("story").notNull(),
  notice: text("notice").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});
