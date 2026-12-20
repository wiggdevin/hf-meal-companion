import { describe, expect, it } from "vitest";
import { defaultSettings } from "@/lib/store";
import { settingsProfileFromRow, settingsProfileToRow } from "@/lib/sync/user-settings";

describe("height and weight display preferences", () => {
  it("defaults older/null rows and older caches to US units and round-trips metric choices", () => {
    expect(settingsProfileFromRow({})).toMatchObject({ heightUnit: "ft_in", weightUnit: "lb" });
    expect(settingsProfileFromRow({ height_unit: null, weight_unit: null })).toMatchObject({ heightUnit: "ft_in", weightUnit: "lb" });
    expect(settingsProfileToRow(defaultSettings())).toMatchObject({ height_unit: "ft_in", weight_unit: "lb" });
    const row = settingsProfileToRow({ ...defaultSettings(), heightUnit: "cm", weightUnit: "kg" });
    expect(row).toMatchObject({ height_unit: "cm", weight_unit: "kg" });
    expect(settingsProfileFromRow(row)).toMatchObject({ heightUnit: "cm", weightUnit: "kg" });
  });
});
