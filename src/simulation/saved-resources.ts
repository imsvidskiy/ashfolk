import type { ToolMaterial } from "../content/weapons.ts";
import type { SimulationSnapshot } from "./simulation.ts";
import type { Person, Weapon } from "./society/person.ts";
import type { Stock } from "./society/stock.ts";
import type { Tribe } from "./society/tribe.ts";

function convertStock(saved: Stock & { stone?: number }): Stock {
  if (saved.stone === undefined) {
    return saved;
  }

  const { stone, ...stock } = saved;

  stock.wood += stone;

  return stock;
}

function convertMaterial(material: ToolMaterial | "stone"): ToolMaterial {
  return material === "stone" ? "wood" : material;
}

function convertTribe(tribe: Tribe): Tribe {
  const stock = convertStock(tribe.stock);
  const tools = convertMaterial(tribe.tools);
  const armory = convertMaterial(tribe.armory);

  if ("stone" in tribe.lastScarcity) {
    const { stone: _, ...lastScarcity } = tribe.lastScarcity;

    return { ...tribe, armory, lastScarcity, stock, tools };
  }

  return stock === tribe.stock && tools === tribe.tools && armory === tribe.armory
    ? tribe
    : { ...tribe, armory, stock, tools };
}

function convertWeapon(weapon: Weapon): Weapon {
  const material = convertMaterial(weapon.material);

  return material === weapon.material ? weapon : { ...weapon, material };
}

function convertPerson(person: Person): Person {
  const { carrying, weapon } = person;
  const resource: string | null = carrying.resource;
  const load: Person["carrying"] = resource === "stone" ? { ...carrying, item: "wood", resource: "wood" } : carrying;
  const equipment = weapon === null ? null : convertWeapon(weapon);

  return load === carrying && equipment === weapon ? person : { ...person, carrying: load, weapon: equipment };
}

function convertLoot<Party extends { loot: Stock }>(party: Party): Party {
  const loot = convertStock(party.loot);

  return loot === party.loot ? party : { ...party, loot };
}

function convertEntries<Entry>(entries: Entry[], convert: (entry: Entry) => Entry): Entry[] {
  let result = entries;

  for (const [index, entry] of entries.entries()) {
    const converted = convert(entry);

    if (converted === entry) {
      continue;
    }

    if (result === entries) {
      result = entries.slice();
    }

    result[index] = converted;
  }

  return result;
}

export function migrateSavedResources(snapshot: SimulationSnapshot): SimulationSnapshot {
  const { society, rivalry } = snapshot;
  const people = convertEntries(society.people, convertPerson);
  const tribes = convertEntries(society.tribes, convertTribe);
  const raids = convertEntries(rivalry.raids, convertLoot);
  const raiders = rivalry.raiders === undefined ? undefined : convertEntries(rivalry.raiders, convertLoot);

  return {
    ...snapshot,
    rivalry: raiders === undefined ? { ...rivalry, raids } : { ...rivalry, raiders, raids },
    society: { ...society, people, tribes },
  };
}
