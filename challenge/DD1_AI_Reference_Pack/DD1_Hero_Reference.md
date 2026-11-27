# Darkest Dungeon I — Hero Reference (AI Edition)

> 19 playable hero classes; Musketeer excluded. Hero stats: Resolve Level 6, weapon rank 5, armor rank 5. Combat skills: Rank 5.
> Ordinary resistance values follow the requested rule: Base Resistance + 60 percentage points. Duelist and Runaway are included.

## Attribute glossary (for AI decision-making)

### Hero attributes
- **MAX HP**: Maximum hit points. Damage reduces current HP; reaching 0 HP triggers Death's Door rather than immediate ordinary death.
- **DODGE**: Flat dodge rating used in the game's hit-resolution calculation. It is not a percentage.
- **SPD**: Speed. It contributes to initiative/action order at the start of a round; ties and action order can also involve the game's random resolution.
- **CRIT**: Critical-hit chance shown as a percentage. A critical hit increases damage and can trigger the hero's critical buff.
- **DMG**: Weapon damage range at the specified weapon rank. Actual damage is modified by skill damage modifiers, buffs, debuffs, protection, resist/other combat rules and random rolls.
- **Crit Bonus Buff**: The hero-specific bonus applied by that hero's critical-hit buff. It is not the hero's base CRIT chance.
- **Movement**: Number of ranks the hero can move forward or backward when a movement effect is applied. This is a capability descriptor, not a movement skill's target range.

### Resistance attributes
- **Stun Resist**: Chance to resist Stun.
- **Blight Resist**: Chance to resist Blight application.
- **Bleed Resist**: Chance to resist Bleed application.
- **Debuff Resist**: Chance to resist stat debuffs.
- **Move Resist**: Chance to resist forced movement (Pull/Push).
- **Disease Resist**: Chance to resist Disease.
- **Trap Resist**: Chance to resist traps.
- **Deathblow Resist**: Chance to resist a Deathblow when the hero is at Death's Door. This is shown separately because the level-scaling comparison table does not list it with the seven ordinary resistances.

**Resistance scaling rule supplied by the user:** ordinary resistance values are Base Resistance + 60 percentage points for Resolve Level 6. For example, 30% base becomes 90%, not 48%. The Heroes comparison table already shows the scaled values for heroes included in that table. Duelist and Runaway are calculated from their page's Base Resistances using the same +60 percentage-point rule. Deathblow Resist is retained at its listed base value.

### Combat skill fields
- **Usable Ranks**: Positions (1–4, front to back) from which the acting hero can use the skill.
- **Target Ranks**: Enemy positions (1–4, front to back) that the skill can target.
- **ACC**: Skill's listed base Accuracy at Rank 5. It is not a guaranteed hit chance; target DODGE, buffs, debuffs and other modifiers affect the final result.
- **DMG Modifier**: Percentage modifier applied to the hero's weapon damage for this skill. `-100%` means the skill has no direct weapon damage unless its effect text specifies another damage source.
- **CRIT Modifier**: Skill-specific modifier to critical chance, in percentage points as listed by the game.
- **Effects**: Wiki's Rank 5 effect text, including status application, chance, duration, movement, self-effects and conditional bonuses where shown.
- **Rank 5**: Highest combat-skill upgrade rank. Hero Resolve Level 6 does not mean combat skills are Rank 6.

### Trinket fields
- **Rarity**: In-game rarity tier as named by the Wiki.
- **Class Restriction**: `Any` means generic/equippable by any eligible hero; a named class means hero-specific.
- **Effect**: Wiki's listed effect text. Conditional clauses and drawbacks are retained; AI should evaluate both benefits and costs.

### Position notation
- **Rank 1** is the front position; **Rank 4** is the rear position.
- **Usable Ranks** are the acting hero's allowed positions, shown by yellow dots in the Wiki skill table.
- **Target Ranks** are the positions the skill can select. Red dots indicate enemy ranks; yellow dots in the target column indicate allied ranks.
- **Target Side** is `Enemy`, `Ally`, or `Self`. A self-targeting skill has no target rank list and is marked `Self`.
- Empty target lists must not be interpreted as "all ranks": check `Target Side`.


---

# Abomination

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 46 |
| DODGE | 27.5 |
| SPD | 9 |
| CRIT | 6 |
| DMG | 11-20 |
| Crit Bonus Buff | +20% DMG |
| Movement | 1 forwards, 2 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 100% |
| Blight Resist | 120% |
| Bleed Resist | 90% |
| Debuff Resist | 80% |
| Move Resist | 100% |
| Disease Resist | 20% |
| Trap Resist | 70% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Transform
- **Form/Stance:** Human Form
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Self
- **Target Ranks:** N/A
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Change to mode: Beast
- +5 SPD (4 rds)
- +30% Blight Resist (4 rds)
- +25% DMG (3 rds)
- Heal 10 HP

**Self Effects:**
- Change to mode: Beast
- +1 SPD (4 rds)
- +20% Blight Resist (4 rds)
- +10% DMG (3 rds)
- Heal 5 HP

**Variant — Beast Form**
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Self
- **Target Ranks:** N/A
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A
**Effects:**
- Change to mode: Human
**Self Effects:**
- Change to mode: Human
- -4 SPD (4 rds)

### Manacles
- **Form/Stance:** Human Form
- **Usable Ranks:** 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 115
- **DMG Modifier:** -60%
- **CRIT Modifier:** 5%

**Effects:**
- Stun (130% base)

**Self Effects:**
- None listed

### Beast's Bile
- **Form/Stance:** Human Form
- **Usable Ranks:** 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 2, 3
- **ACC:** 115
- **DMG Modifier:** -90%
- **CRIT Modifier:** 6%

**Effects:**
- Blight (140% base) 5 pts/rd for 3 rds
- -33% Blight Resist (140% base, 3 rds)

**Self Effects:**
- None listed

### Absolution
- **Form/Stance:** Human Form
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Self
- **Target Ranks:** N/A
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Stress -10

**Self Effects:**
- Stress -7

### Rake
- **Form/Stance:** Beast Form
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 110
- **DMG Modifier:** -50%
- **CRIT Modifier:** 1%

**Effects:**
- None listed

**Self Effects:**
- Rake:
- +25% DMG (4 rds)

### Rage
- **Form/Stance:** Beast Form
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 105
- **DMG Modifier:** +0%
- **CRIT Modifier:** 11.5%

**Effects:**
- None listed

**Self Effects:**
- None listed

### Slam
- **Form/Stance:** Beast Form
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 100
- **DMG Modifier:** -25%
- **CRIT Modifier:** 5%

**Effects:**
- Knockback 2 (140% base)
- -20 DODGE (140% base, 4 rds)
- -6 SPD (140% base, 4 rds)

**Self Effects:**
- Forward 1

---

# Antiquarian

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 29 |
| DODGE | 30 |
| SPD | 7 |
| CRIT | 5 |
| DMG | 5-9 |
| Crit Bonus Buff | +10 DODGE |
| Movement | 2 forwards, 2 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 80% |
| Blight Resist | 80% |
| Bleed Resist | 80% |
| Debuff Resist | 80% |
| Move Resist | 80% |
| Disease Resist | 20% |
| Trap Resist | 70% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Nervous Stab
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 105
- **DMG Modifier:** +0%
- **CRIT Modifier:** 7%

**Effects:**
- None listed

**Self Effects:**
- None listed

### Festering Vapours
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 115
- **DMG Modifier:** -75%
- **CRIT Modifier:** 4%

**Effects:**
- Blight (140% base) 4 pt/rd for 3 rds
- -36% Blight Resist (140% base, 3 rds)

**Self Effects:**
- None listed

### Get Down!
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Self
- **Target Ranks:** N/A
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Back 2 +15% Blight Skill Chance
- +25 DODGE
- +5 SPD (4 rds)

**Self Effects:**
- Back 2 +10% Blight Skill Chance
- +15 DODGE
- +1 SPD (4 rds)

### Flashpowder
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 115
- **DMG Modifier:** -100%
- **CRIT Modifier:** N/A

**Effects:**
- -15 ACC (140% base, 2 rds)
- Bypass/Remove Stealth

**Self Effects:**
- None listed

### Fortifying Vapours
- **Usable Ranks:** 1, 2
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- +15% Bleed Resist
- +15% Blight Resist (3 rds)

**Self Effects:**
- None listed

### Invigorating Vapours
- **Usable Ranks:** 1, 2
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- +10 DODGE (3 rds)

**Self Effects:**
- None listed

### Protect Me
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- +8 DODGE (4 rds)
- +20% PROT (4 rds)
- Mark Target (3 rds)
- Force Guard by Ally (2 rds)

**Self Effects:**
- None listed

---

# Arbalest

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 47 |
| DODGE | 20 |
| SPD | 5 |
| CRIT | 10 |
| DMG | 7-14 |
| Crit Bonus Buff | +33% DMG vs Marked |
| Movement | 0 forwards, 2 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 100% |
| Blight Resist | 90% |
| Bleed Resist | 90% |
| Debuff Resist | 90% |
| Move Resist | 100% |
| Disease Resist | 30% |
| Trap Resist | 70% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Sniper Shot
- **Usable Ranks:** 1, 2
- **Target Side:** Enemy
- **Target Ranks:** 2, 3, 4
- **ACC:** 115
- **DMG Modifier:** +0%
- **CRIT Modifier:** 9%

**Effects:**
- +100% DMG vs Marked
- +13% CRIT vs Marked

**Self Effects:**
- None listed

### Suppressing Fire
- **Usable Ranks:** 1, 2
- **Target Side:** Enemy
- **Target Ranks:** 3, 4
- **ACC:** 115
- **DMG Modifier:** -80%
- **CRIT Modifier:** -6%

**Effects:**
- -20 ACC (140% base)
- -19% CRIT (140% base) (2 rds)

**Self Effects:**
- None listed

### Sniper's Mark
- **Usable Ranks:** 1, 2
- **Target Side:** Enemy
- **Target Ranks:** 2, 3, 4
- **ACC:** 120
- **DMG Modifier:** -100%
- **CRIT Modifier:** N/A

**Effects:**
- Mark Target (3 rds)
- -30 DODGE (140% base, 2 rds)

**Self Effects:**
- None listed

### Bola
- **Usable Ranks:** 1, 2
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 115
- **DMG Modifier:** -50%
- **CRIT Modifier:** 6%

**Effects:**
- Knockback 1 (105% base)

**Self Effects:**
- None listed

### Blindfire
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 95
- **DMG Modifier:** -10%
- **CRIT Modifier:** 4%

**Effects:**
- Random Target

**Self Effects:**
- +5 SPD (4 rds)

### Battlefield Bandage
- **Usable Ranks:** 1, 2
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- +38% Healing Received (3 rds)

**Self Effects:**
- None listed

### Rallying Flare
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 115
- **DMG Modifier:** -100%
- **CRIT Modifier:** N/A

**Effects:**
- Bypass/Remove Stealth
- Torch +7
- Other Heroes:
- Clear Stun
- Clear Marked Target
- Stress -3 (67% chance)

**Self Effects:**
- None listed

---

# Bounty Hunter

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 45 |
| DODGE | 25 |
| SPD | 7 |
| CRIT | 8 |
| DMG | 8-16 |
| Crit Bonus Buff | +33% DMG vs Marked |
| Movement | 2 forwards, 2 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 100% |
| Blight Resist | 90% |
| Bleed Resist | 90% |
| Debuff Resist | 90% |
| Move Resist | 100% |
| Disease Resist | 20% |
| Trap Resist | 100% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Collect Bounty
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 105
- **DMG Modifier:** +0%
- **CRIT Modifier:** 11%

**Effects:**
- +90% DMG vs Marked
- +35% DMG vs Human

**Self Effects:**
- None listed

### Mark for Death
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 120
- **DMG Modifier:** -100%
- **CRIT Modifier:** N/A

**Effects:**
- Mark Target (3 rds)
- -20% PROT (140% base, 3 rds)

**Self Effects:**
- +5 SPD (2 rds)

### Come Hither
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 3, 4
- **ACC:** 110
- **DMG Modifier:** -80%
- **CRIT Modifier:** 4%

**Effects:**
- Mark Target (2 rds)
- Pull 2 (140% base)

**Self Effects:**
- None listed

### Uppercut
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 110
- **DMG Modifier:** -67%
- **CRIT Modifier:** 4%

**Effects:**
- Knockback 2 (140% base)
- Stun (140% base)

**Self Effects:**
- None listed

### Flashbang
- **Usable Ranks:** 1, 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 2, 3, 4
- **ACC:** 115
- **DMG Modifier:** -100%
- **CRIT Modifier:** N/A

**Effects:**
- Stun (150% base) Shuffle Single (140% base)

**Self Effects:**
- None listed

### Finish Him
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 105
- **DMG Modifier:** +0%
- **CRIT Modifier:** 9%

**Effects:**
- +60% DMG vs Stunned

**Self Effects:**
- None listed

### Caltrops
- **Usable Ranks:** 1, 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 3, 4
- **ACC:** 110
- **DMG Modifier:** -95%
- **CRIT Modifier:** 9%

**Effects:**
- Bleed (140% base) 4 pts/rd for 3 rds
- +20% DMG Taken (140% base)
- -8 SPD (140% base) (3 rds)

**Self Effects:**
- None listed

---

# Crusader

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 61 |
| DODGE | 25 |
| SPD | 3 |
| CRIT | 7 |
| DMG | 10-19 |
| Crit Bonus Buff | +15% PROT |
| Movement | 1 forwards, 1 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 100% |
| Blight Resist | 90% |
| Bleed Resist | 90% |
| Debuff Resist | 90% |
| Move Resist | 100% |
| Disease Resist | 30% |
| Trap Resist | 70% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Smite
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 105
- **DMG Modifier:** +0%
- **CRIT Modifier:** 4%

**Effects:**
- +35% DMG vs Unholy

**Self Effects:**
- None listed

### Zealous Accusation
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 105
- **DMG Modifier:** -40%
- **CRIT Modifier:** 0%

**Effects:**
- None listed

**Self Effects:**
- None listed

### Stunning Blow
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 110
- **DMG Modifier:** -50%
- **CRIT Modifier:** 4%

**Effects:**
- Stun (140% base)

**Self Effects:**
- None listed

### Bulwark of Faith
- **Usable Ranks:** 3, 4
- **Target Side:** Self
- **Target Ranks:** N/A
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- +30% PROT (1 Battle)
- Mark Self (1 Battle)

**Self Effects:**
- +20% PROT (1 Battle)
- Mark Self (1 Battle)

### Battle Heal
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- 5-6

**Self Effects:**
- None listed

### Holy Lance
- **Usable Ranks:** 1, 2
- **Target Side:** Enemy
- **Target Ranks:** 2, 3, 4
- **ACC:** 105
- **DMG Modifier:** +0%
- **CRIT Modifier:** 10.5%

**Effects:**
- +35% DMG vs Unholy

**Self Effects:**
- Forward 1

### Inspiring Cry
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Stress -8
- Torch +10

**Self Effects:**
- None listed

---

# Duelist

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 37 |
| DODGE | 25 |
| SPD | 8 |
| CRIT | 9% |
| DMG | 8-13 |
| Movement | 3 forwards, 3 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 90% |
| Blight Resist | 90% |
| Bleed Resist | 90% |
| Debuff Resist | 100% |
| Move Resist | 90% |
| Disease Resist | 90% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Anticipation
- **Form/Stance:** Defensive Stance
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Self
- **Target Ranks:** N/A
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Activates Riposte (2 rds)
- Change to mode: Aggressive
- +5% CRT while Riposte active (4 rds)

**Self Effects:**
- Activates Riposte (2 rds)
- Change to mode: Aggressive
- +3% CRT while Riposte active (4 rds)

**Variant — Aggressive Stance**
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Self
- **Target Ranks:** N/A
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A
**Effects:**
- Activates Riposte (2 rds)
- Change to mode: Defensive
- +5 DODGE while Riposte active (4 rds)
**Self Effects:**
- Activates Riposte (2 rds)
- Change to mode: Defensive
- +3 DODGE while Riposte active (4 rds)

### Touché
- **Form/Stance:** Defensive Stance
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 110
- **DMG Modifier:** +0%
- **CRIT Modifier:** 5%

**Effects:**
- None listed

**Self Effects:**
- Back 1
- +50 DODGE until next Dodge (4 rds)

### Feint
- **Form/Stance:** Defensive Stance
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 115
- **DMG Modifier:** -50%
- **CRIT Modifier:** 12%

**Effects:**
- -10 ACC vs Marked (150% Base)
- -30% PROT (150% Base)

**Self Effects:**
- Mark Self (2 rds) Riposte :
- +35% DMG (4 rds)

### Disengage
- **Form/Stance:** Defensive Stance
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 115
- **DMG Modifier:** -50%
- **CRIT Modifier:** 3%

**Effects:**
- None listed

**Self Effects:**
- Back 3
- +8 SPD (4 rds)
- +10 ACC (4 rds)
- Attacks usable in any position / Attacks can target any position (2 rds)
- +40 DODGE if in Position 4 (3 rds)

### Flèche
- **Form/Stance:** Aggressive Stance
- **Usable Ranks:** 1, 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 110
- **DMG Modifier:** +25%
- **CRIT Modifier:** 13%

**Effects:**
- None listed

**Self Effects:**
- Forward 2
- Mark Self (2 rds)

### Coup de Grâce
- **Form/Stance:** Aggressive Stance
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 115
- **DMG Modifier:** -60%
- **CRIT Modifier:** 11%

**Effects:**
- Armor Piercing
- +100% CRT vs Stunned

**Self Effects:**
- On Kill: +1 Actions

### The Boot
- **Form/Stance:** Aggressive Stance
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 115
- **DMG Modifier:** -40%
- **CRIT Modifier:** 5%

**Effects:**
- Stun (140% base)
- Knockback 1 (150% base)

**Self Effects:**
- Forward 1

---

# Flagellant

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 38 |
| DODGE | 20 |
| SPD | 9 |
| CRIT | 6 |
| DMG | 5-11 |
| Crit Bonus Buff | +20% Bleed Skill Chance |
| Movement | 3 forwards, 1 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 110% |
| Blight Resist | 90% |
| Bleed Resist | 125% |
| Debuff Resist | 90% |
| Move Resist | 110% |
| Disease Resist | 40% |
| Trap Resist | 60% |
| Deathblow Resist | 73% (base; not scaled) |

## Combat Skills (Rank 5)

### Punish
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 115
- **DMG Modifier:** 100%
- **CRIT Modifier:** 9%

**Effects:**
- Bleed (140% base) 6 pts/rd for 3 rds
- -33% Bleed Resist (140% base, 3 rds)

**Self Effects:**
- None listed

### Rain of Sorrows
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 3, 4
- **ACC:** 115
- **DMG Modifier:** -67%
- **CRIT Modifier:** 6%

**Effects:**
- Bleed (140% base) 5 pts/rd for 3 rds
- -33% Bleed Resist (140% base, 3 rds)

**Self Effects:**
- None listed

### Exsanguinate
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 110
- **DMG Modifier:** 100%
- **CRIT Modifier:** 7%

**Effects:**
- Bleed (140% base) 9 pts/rd for 3 rds

**Self Effects:**
- Heal 50% max HP -25% Healing Skills -25% Healing Received
- -3 SPD (3 rds)

### Reclaim
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Bleed (160% base) 5 pts/rd for 3 rds

**Self Effects:**
- Bleed (120% base) 3 pts/rd for 3 rds

### Redeem
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Heal 50% max HP -25% Healing Skills -25% Healing Received
- -3 SPD (3 rds)

**Self Effects:**
- Heal 35% max HP -25% Healing Skills -25% Healing Received
- -3 SPD (3 rds)

### Endure
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- +6
- Stress
- +3 SPD (4 rds)

**Self Effects:**
- +10
- Stress
- +1 SPD (4 rds)

### Suffer
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Mark Self (2 rds)
- Receive Blight / Bleed
- -40% Stress (4 rds) +10% Death Blow Resist (4 rds)

**Self Effects:**
- Mark Self (2 rds)
- Receive Blight / Bleed
- -20% Stress (4 rds) +6% Death Blow Resist (4 rds)

---

# Grave Robber

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 36 |
| DODGE | 30 |
| SPD | 10 |
| CRIT | 10 |
| DMG | 7-14 |
| Crit Bonus Buff | +10 DODGE |
| Movement | 2 forwards, 2 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 80% |
| Blight Resist | 110% |
| Bleed Resist | 90% |
| Debuff Resist | 90% |
| Move Resist | 80% |
| Disease Resist | 30% |
| Trap Resist | 110% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Pick to the Face
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 110
- **DMG Modifier:** -15%
- **CRIT Modifier:** 5%

**Effects:**
- Armor Piercing

**Self Effects:**
- None listed

### Lunge
- **Usable Ranks:** 1, 2
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 115
- **DMG Modifier:** +40%
- **CRIT Modifier:** 12%

**Effects:**
- +33% DMG vs Blighted

**Self Effects:**
- Forward 2

### Flashing Daggers
- **Usable Ranks:** 1, 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 2, 3
- **ACC:** 110
- **DMG Modifier:** -33%
- **CRIT Modifier:** -1%

**Effects:**
- -33% Bleed Resist (140% base, 3 rds)

**Self Effects:**
- None listed

### Shadow Fade
- **Usable Ranks:** 3, 4
- **Target Side:** Self
- **Target Ranks:** N/A
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Back 2
- Stealth (2 rds)
- +100% DMG (2 rds)
- +8% CRIT (2 rds)
- +15 DODGE (4 rds)

**Self Effects:**
- Back 2
- Stealth (2 rds)
- +80% DMG (2 rds)
- +4% CRIT (2 rds)
- +10 DODGE (4 rds)

### Thrown Dagger
- **Usable Ranks:** 1, 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 2, 3, 4
- **ACC:** 110
- **DMG Modifier:** -10%
- **CRIT Modifier:** 12%

**Effects:**
- +40% DMG vs Marked
- +33% DMG vs Blighted

**Self Effects:**
- +10 ACC (4 rds)

### Poison Dart
- **Usable Ranks:** 1, 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 115
- **DMG Modifier:** -60%
- **CRIT Modifier:** 11.5%

**Effects:**
- Blight (140% base) 4 pts/rd for 4 rds
- -33% Blight Resist (140% base, 3 rds)

**Self Effects:**
- None listed

### Toxin Trickery
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Self
- **Target Ranks:** N/A
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Cure Blight / Bleed
- +13 DODGE
- +4 SPD (1 Battle)

**Self Effects:**
- Cure Blight / Bleed
- +9 DODGE
- +2 SPD (1 Battle)

---

# Hellion

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 46 |
| DODGE | 30 |
| SPD | 6 |
| CRIT | 9 |
| DMG | 10-19 |
| Crit Bonus Buff | +33% DMG vs Bleeding |
| Movement | 1 forwards, 0 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 100% |
| Blight Resist | 100% |
| Bleed Resist | 100% |
| Debuff Resist | 90% |
| Move Resist | 100% |
| Disease Resist | 30% |
| Trap Resist | 80% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Wicked Hack
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 105
- **DMG Modifier:** +0%
- **CRIT Modifier:** 8%

**Effects:**
- None listed

**Self Effects:**
- None listed

### Iron Swan
- **Usable Ranks:** 4
- **Target Side:** Enemy
- **Target Ranks:** 4
- **ACC:** 105
- **DMG Modifier:** +0%
- **CRIT Modifier:** 9%

**Effects:**
- None listed

**Self Effects:**
- None listed

### Barbaric YAWP!
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 115
- **DMG Modifier:** -100%
- **CRIT Modifier:** N/A

**Effects:**
- Stun (150% base)

**Self Effects:**
- -20% DMG
- -3 SPD (3 rds)

### If It Bleeds
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 2, 3
- **ACC:** 105
- **DMG Modifier:** -35%
- **CRIT Modifier:** 4%

**Effects:**
- Bleed (140% base) 4 pts/rd for 3 rds

**Self Effects:**
- None listed

### Breakthrough
- **Usable Ranks:** 1, 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 105
- **DMG Modifier:** -50%
- **CRIT Modifier:** 3%

**Effects:**
- None listed

**Self Effects:**
- Forward 1
- -10% DMG
- -1 SPD (3 rds)

### Adrenaline Rush
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Self
- **Target Ranks:** N/A
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Cure Blight / Bleed
- +10 ACC
- +30% DMG (4 rds)

**Self Effects:**
- Cure Blight / Bleed
- +5 ACC
- +20% DMG (4 rds)

### Bleed Out
- **Usable Ranks:** 4
- **Target Side:** Enemy
- **Target Ranks:** 1
- **ACC:** 105
- **DMG Modifier:** +20%
- **CRIT Modifier:** 10%

**Effects:**
- Bleed (140% base) 5 pts/rd for 3 rds

**Self Effects:**
- -20% DMG
- -3 SPD (3 rds)

---

# Highwayman

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 43 |
| DODGE | 30 |
| SPD | 7 |
| CRIT | 9 |
| DMG | 9-16 |
| Crit Bonus Buff | +2 SPD |
| Movement | 2 forwards, 2 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 90% |
| Blight Resist | 90% |
| Bleed Resist | 90% |
| Debuff Resist | 90% |
| Move Resist | 90% |
| Disease Resist | 30% |
| Trap Resist | 100% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Wicked Slice
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 105
- **DMG Modifier:** +15%
- **CRIT Modifier:** 9%

**Effects:**
- None listed

**Self Effects:**
- None listed

### Pistol Shot
- **Usable Ranks:** 1, 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 2, 3, 4
- **ACC:** 105
- **DMG Modifier:** -15%
- **CRIT Modifier:** 11.5%

**Effects:**
- +50% DMG vs Marked

**Self Effects:**
- None listed

### Point Blank Shot
- **Usable Ranks:** 4
- **Target Side:** Enemy
- **Target Ranks:** 1
- **ACC:** 115
- **DMG Modifier:** +50%
- **CRIT Modifier:** 9%

**Effects:**
- Knockback 1 (140% base)

**Self Effects:**
- Back 1

### Grapeshot Blast
- **Usable Ranks:** 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 95
- **DMG Modifier:** -50%
- **CRIT Modifier:** -5%

**Effects:**
- +8% Crits Received (140% base, 3 rds)

**Self Effects:**
- None listed

### Tracking Shot
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 2, 3, 4
- **ACC:** 115
- **DMG Modifier:** -80%
- **CRIT Modifier:** 1%

**Effects:**
- Bypass/Remove Stealth

**Self Effects:**
- +10 ACC
- +8% CRIT
- +20% DMG (1 Battle)

### Duelist's Advance
- **Usable Ranks:** 1, 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 110
- **DMG Modifier:** -20%
- **CRIT Modifier:** 9%

**Effects:**
- None listed

**Self Effects:**
- Forward 1
- Activates Riposte (3 rds) Riposte :
- -15% DMG,
- +5% CRIT (3 rds)

### Open Vein
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 115
- **DMG Modifier:** -15%
- **CRIT Modifier:** 4%

**Effects:**
- Bleed (140% base) 4 pts/rd for 3 rds
- -33% Bleed Resist (140% base),
- -3 SPD (140% base) (3 rds)

**Self Effects:**
- None listed

---

# Houndmaster

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 37 |
| DODGE | 30 |
| SPD | 7 |
| CRIT | 8 |
| DMG | 7-13 |
| Crit Bonus Buff | +20% Bleed Skill Chance |
| Movement | 2 forwards, 2 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 100% |
| Blight Resist | 100% |
| Bleed Resist | 100% |
| Debuff Resist | 90% |
| Move Resist | 100% |
| Disease Resist | 30% |
| Trap Resist | 100% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Hound's Rush
- **Usable Ranks:** 1, 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 105
- **DMG Modifier:** +0%
- **CRIT Modifier:** 9%

**Effects:**
- Bleed (140% base) 2 pts/rd for 3 rds
- +35% DMG vs Beast
- +100% DMG vs Marked

**Self Effects:**
- None listed

### Hound's Harry
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 105
- **DMG Modifier:** -75%
- **CRIT Modifier:** -1%

**Effects:**
- Bleed (150% base) 3 pts/rd for 3 rds

**Self Effects:**
- None listed

### Target Whistle
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 120
- **DMG Modifier:** -100%
- **CRIT Modifier:** N/A

**Effects:**
- Mark Target (3 rds)
- -30% PROT (170% base, 4 rds)

**Self Effects:**
- None listed

### Cry Havoc
- **Usable Ranks:** 1, 2
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Stress -6 (74% base)

**Self Effects:**
- None listed

### Guard Dog
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- +20 DODGE (3 rds)

**Self Effects:**
- +10 DODGE (3 rds)

### Lick Wounds
- **Usable Ranks:** 1, 2, 3
- **Target Side:** Self
- **Target Ranks:** N/A
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- 8

**Self Effects:**
- None listed

### Blackjack
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 115
- **DMG Modifier:** -65%
- **CRIT Modifier:** 9%

**Effects:**
- Stun (150% base)

**Self Effects:**
- None listed

---

# Jester

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 35 |
| DODGE | 35 |
| SPD | 9 |
| CRIT | 8 |
| DMG | 7-13 |
| Crit Bonus Buff | +40% Stress Skills |
| Movement | 3 forwards, 3 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 80% |
| Blight Resist | 100% |
| Bleed Resist | 90% |
| Debuff Resist | 100% |
| Move Resist | 80% |
| Disease Resist | 20% |
| Trap Resist | 90% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Dirk Stab
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 105
- **DMG Modifier:** +0%
- **CRIT Modifier:** 9%

**Effects:**
- None listed

**Self Effects:**
- Forward 1
- Bypass Guard
- Finale :
- +30% DMG (8 rds)

### Harvest
- **Usable Ranks:** 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 2, 3
- **ACC:** 110
- **DMG Modifier:** -50%
- **CRIT Modifier:** 4%

**Effects:**
- Bleed (140% base) 4 pts/rd for 3 rds

**Self Effects:**
- Finale :
- +30% DMG (8 rds)

### Finale
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 160
- **DMG Modifier:** +50%
- **CRIT Modifier:** 9%

**Effects:**
- None listed

**Self Effects:**
- Back 3
- -25 DODGE
- -3 SPD
- +100% Stress (1 Battle)

### Solo
- **Usable Ranks:** 1, 2
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 145
- **DMG Modifier:** -100%
- **CRIT Modifier:** N/A

**Effects:**
- None listed

**Self Effects:**
- Forward 3
- Mark Self (3 rds)
- +30 DODGE (4 rds)
- Finale :
- +75% DMG (8 rds)
- Finale :
- +8% CRIT (8 rds)

### Slice Off
- **Usable Ranks:** 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 2, 3
- **ACC:** 115
- **DMG Modifier:** -33%
- **CRIT Modifier:** 12%

**Effects:**
- Bleed (140% base) 5 pts/rd for 3 rds

**Self Effects:**
- Finale :
- +30% DMG (8 rds)

### Battle Ballad
- **Usable Ranks:** 1, 2
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Finale :
- +30% DMG
- Finale :
- +8% CRIT (8 rds)

**Self Effects:**
- Finale :
- +30% DMG (8 rds)
- Finale :
- +8% CRIT (8 rds)

### Inspiring Tune
- **Usable Ranks:** 1, 2
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Finale :
- +30% DMG (8 rds)
- Finale :
- +8% CRIT (8 rds)

**Self Effects:**
- None listed

---

# Leper

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 63 |
| DODGE | 20 |
| SPD | 4 |
| CRIT | 5 |
| DMG | 13-26 |
| Crit Bonus Buff | +10 ACC |
| Movement | 1 forwards, 0 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 120% |
| Blight Resist | 100% |
| Bleed Resist | 70% |
| Debuff Resist | 100% |
| Move Resist | 110% |
| Disease Resist | 20% |
| Trap Resist | 70% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Chop
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 95
- **DMG Modifier:** +0%
- **CRIT Modifier:** 7%

**Effects:**
- None listed

**Self Effects:**
- None listed

### Hew
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 95
- **DMG Modifier:** -50%
- **CRIT Modifier:** 0%

**Effects:**
- None listed

**Self Effects:**
- None listed

### Purge
- **Usable Ranks:** 4
- **Target Side:** Enemy
- **Target Ranks:** 1
- **ACC:** 105
- **DMG Modifier:** -40%
- **CRIT Modifier:** 4%

**Effects:**
- Knockback 3 (140% base) Clear all Corpses

**Self Effects:**
- +5 ACC (4 rds)

### Revenge
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Self
- **Target Ranks:** N/A
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- +15 ACC /
- +35% DMG /
- +11% CRIT
- -10 DODGE /
- +25% DMG Taken (1 Battle)

**Self Effects:**
- +10 ACC /
- +25% DMG /
- +7% CRIT
- -10 DODGE /
- +25% DMG Taken (1 Battle)

### Withstand
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Self
- **Target Ranks:** N/A
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Mark Self /
- +30% PROT +30% Blight , Bleed , Debuff , Move Resist (1 Battle)

**Self Effects:**
- Mark Self /
- +20% PROT +30% Blight , Bleed , Debuff , Move Resist (1 Battle)

### Solemnity
- **Usable Ranks:** 3, 4
- **Target Side:** Self
- **Target Ranks:** N/A
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Stress -7

**Self Effects:**
- Stress -5

### Intimidate
- **Usable Ranks:** 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 115
- **DMG Modifier:** -80%
- **CRIT Modifier:** 0%

**Effects:**
- Bypass/Remove Stealth
- -33% DMG (140% base)
- -5 SPD (140% base) (3 rds)

**Self Effects:**
- Mark Self
- +4 SPD (4 rds)

---

# Man-at-Arms

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 55 |
| DODGE | 25 |
| SPD | 5 |
| CRIT | 6 |
| DMG | 8-14 |
| Crit Bonus Buff | -33% Stress |
| Movement | 2 forwards, 2 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 100% |
| Blight Resist | 90% |
| Bleed Resist | 100% |
| Debuff Resist | 90% |
| Move Resist | 100% |
| Disease Resist | 30% |
| Trap Resist | 70% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Crush
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 105
- **DMG Modifier:** +0%
- **CRIT Modifier:** 9%

**Effects:**
- None listed

**Self Effects:**
- None listed

### Rampart
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 110
- **DMG Modifier:** -60%
- **CRIT Modifier:** 9%

**Effects:**
- Knockback 1 (140% base)
- Stun (140% base)

**Self Effects:**
- Forward 1

### Bellow
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 110
- **DMG Modifier:** -100%
- **CRIT Modifier:** N/A

**Effects:**
- -10 DODGE (140% base)
- -7 SPD (140% base)
- +5% Crits Received while Marked (140% base) (3 rds)

**Self Effects:**
- None listed

### Defender
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- +30% PROT (4 rds)

**Self Effects:**
- +15% PROT (4 rds)

### Retribution
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 105
- **DMG Modifier:** -75%
- **CRIT Modifier:** 6.5%

**Effects:**
- None listed

**Self Effects:**
- Mark Self (2 rds)
- Activates Riposte (3 rds) Riposte :
- -20% DMG,
- +4% CRIT (3 rds)

### Command
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- +10 ACC
- +8% CRT
- +25% DMG while Guarded (3 rds)

**Self Effects:**
- None listed

### Bolster
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- +10 DODGE (1 Battle)
- -20% Stress (1 Battle)

**Self Effects:**
- None listed

---

# Occultist

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 35 |
| DODGE | 30 |
| SPD | 8 |
| CRIT | 10 |
| DMG | 7-13 |
| Crit Bonus Buff | +25% Healing Skills |
| Movement | 2 forwards, 2 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 80% |
| Blight Resist | 90% |
| Bleed Resist | 100% |
| Debuff Resist | 120% |
| Move Resist | 80% |
| Disease Resist | 40% |
| Trap Resist | 70% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Sacrifical Stab
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 100
- **DMG Modifier:** +0%
- **CRIT Modifier:** 13%

**Effects:**
- +35% DMG vs Eldritch

**Self Effects:**
- None listed

### Abyssal Artillery
- **Usable Ranks:** 1, 2
- **Target Side:** Enemy
- **Target Ranks:** 3, 4
- **ACC:** 105
- **DMG Modifier:** -33%
- **CRIT Modifier:** 4%

**Effects:**
- +25% DMG vs Eldritch

**Self Effects:**
- None listed

### Weakening Curse
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 115
- **DMG Modifier:** -75%
- **CRIT Modifier:** 9%

**Effects:**
- -20% DMG (140% base)
- -20% PROT (140% base) (3 rds)

**Self Effects:**
- None listed

### Wyrd Reconstruction
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Bleed (85% base) 3 pt/rd for 3 rds

**Self Effects:**
- None listed

### Vulnerability Hex
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 115
- **DMG Modifier:** -90%
- **CRIT Modifier:** 9%

**Effects:**
- Mark Target (3 rds)
- -20 DODGE (140% base, 3 rds)

**Self Effects:**
- None listed

### Hands from the Abyss
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 110
- **DMG Modifier:** -50%
- **CRIT Modifier:** 13%

**Effects:**
- Torch -5
- Stun (150% base)

**Self Effects:**
- None listed

### Daemon's Pull
- **Usable Ranks:** 1, 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 3, 4
- **ACC:** 110
- **DMG Modifier:** -50%
- **CRIT Modifier:** 9%

**Effects:**
- Pull 2 (140% base) Clear all Corpses

**Self Effects:**
- None listed

---

# Plague Doctor

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 38 |
| DODGE | 20 |
| SPD | 9 |
| CRIT | 6 |
| DMG | 7-13 |
| Crit Bonus Buff | +20% Blight Skill Chance |
| Movement | 1 forwards, 1 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 80% |
| Blight Resist | 120% |
| Bleed Resist | 80% |
| Debuff Resist | 110% |
| Move Resist | 80% |
| Disease Resist | 50% |
| Trap Resist | 80% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Noxious Blast
- **Usable Ranks:** 1, 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 115
- **DMG Modifier:** -80%
- **CRIT Modifier:** 9%

**Effects:**
- Blight (140% base) 7 pts/rd for 3 rds
- -7 ACC (140% base, 3 rds)

**Self Effects:**
- None listed

### Plague Grenade
- **Usable Ranks:** 1, 2
- **Target Side:** Enemy
- **Target Ranks:** 3, 4
- **ACC:** 115
- **DMG Modifier:** -90%
- **CRIT Modifier:** 4%

**Effects:**
- Blight (140% base) 6 pts/rd for 3 rds

**Self Effects:**
- None listed

### Blinding Gas
- **Usable Ranks:** 1, 2
- **Target Side:** Enemy
- **Target Ranks:** 3, 4
- **ACC:** 115
- **DMG Modifier:** -100%
- **CRIT Modifier:** N/A

**Effects:**
- Stun (140% base)

**Self Effects:**
- None listed

### Incision
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 105
- **DMG Modifier:** +0%
- **CRIT Modifier:** 9%

**Effects:**
- Bleed (140% base) 4 pts/rd for 3 rds

**Self Effects:**
- None listed

### Battlefield Medicine
- **Usable Ranks:** 1, 2
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Cure Blight / Bleed

**Self Effects:**
- None listed

### Emboldening Vapours
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- +25% DMG
- +5 SPD (1 Battle)

**Self Effects:**
- None listed

### Disorienting Blast
- **Usable Ranks:** 1, 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 2, 3, 4
- **ACC:** 115
- **DMG Modifier:** -100%
- **CRIT Modifier:** N/A

**Effects:**
- Shuffle Single (140% base)
- Stun (140% base) Clear all Corpses

**Self Effects:**
- None listed

---

# Runaway

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 38 |
| DODGE | 25 |
| SPD | 7 |
| CRIT | 8% |
| DMG | 7-13 |
| Movement | 2 forwards, 1 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 80% |
| Blight Resist | 100% |
| Bleed Resist | 100% |
| Debuff Resist | 80% |
| Move Resist | 90% |
| Disease Resist | 90% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Searing Strike
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 105
- **DMG Modifier:** +0%
- **CRIT Modifier:** 6%

**Effects:**
- 5
- +35% DMG vs Burning

**Self Effects:**
- None listed

### Firefly
- **Usable Ranks:** 1, 2
- **Target Side:** Enemy
- **Target Ranks:** 2, 3, 4
- **ACC:** 105
- **DMG Modifier:** -75%
- **CRIT Modifier:** 7%

**Effects:**
- 9
- Debuff: -50% Burn Decay (140% base, 1 rd)
- Torch +6

**Self Effects:**
- None listed

### Run and Hide
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Self
- **Target Ranks:** N/A
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Back 2
- Stealth (4 rds)
- Cannot be Stealthed while in Position 1 or 2
- While Stealthed:
- Heal 5 pts/rd for 3 rds

**Self Effects:**
- Back 2
- Stealth (4 rds)
- Cannot be Stealthed while in Position 1 or 2
- While Stealthed:
- Heal 2 pts/rd for 2 rds

### Ransack
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 105
- **DMG Modifier:** -10%
- **CRIT Modifier:** 6%

**Effects:**
- Pull 1 (140% base)
- +10 ACC while Stealthed Clear all Corpses

**Self Effects:**
- Forward 1

### Hearthlight
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 120
- **DMG Modifier:** -100%
- **CRIT Modifier:** N/A

**Effects:**
- Bypass Stealth Remove Stealth
- Torch +8

**Self Effects:**
- All Heroes:
- +10 ACC
- +14% CRIT versus Burning

### Controlled Burn
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 115
- **DMG Modifier:** -100%
- **CRIT Modifier:** N/A

**Effects:**
- 6
- Torch +6 Apply Controlled Burn Debuff (4) to enemy rank

**Self Effects:**
- None listed

### Backdraft
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 115
- **DMG Modifier:** -50%
- **CRIT Modifier:** 11%

**Effects:**
- Bypass Guard
- Requires Burn ing Target
- Also Deals Damage to Position Behind Target
- On Each Target:
- +25% DMG per Burn Stack
- Copy Burn from 1st Target to 2nd Target
- Cure 1st Target Burn

**Self Effects:**
- None listed

---

# Shieldbreaker

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 36 |
| DODGE | 28 |
| SPD | 9 |
| CRIT | 10 |
| DMG | 9-18 |
| Crit Bonus Buff | +15% PROT |
| Movement | 2 forwards, 2 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 110% |
| Blight Resist | 80% |
| Bleed Resist | 90% |
| Debuff Resist | 90% |
| Move Resist | 110% |
| Disease Resist | 30% |
| Trap Resist | 80% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Pierce
- **Form/Stance:** Combat Abilities
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 110
- **DMG Modifier:** -10%
- **CRIT Modifier:** 9%

**Effects:**
- Armor Piercing

**Self Effects:**
- Forward 1

### Puncture
- **Form/Stance:** Combat Abilities
- **Usable Ranks:** 1, 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 110
- **DMG Modifier:** -50%
- **CRIT Modifier:** 0%

**Effects:**
- Bypass Guard / Break Guard Can't be Guarded (500% base, 2 rds)
- Pull 2 (140% base)
- -3 SPD (140% base, 4 rds)

**Self Effects:**
- Forward 1

### Adder's Kiss
- **Form/Stance:** Combat Abilities
- **Usable Ranks:** 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 110
- **DMG Modifier:** +0%
- **CRIT Modifier:** 9%

**Effects:**
- Blight (140% base) 5 pts/rd for 3rds

**Self Effects:**
- Back 1

### Impale
- **Form/Stance:** Combat Abilities
- **Usable Ranks:** 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 110
- **DMG Modifier:** -60%
- **CRIT Modifier:** -2%

**Effects:**
- Blight (140% base) 2 pts/rd for 3 rds

**Self Effects:**
- Back 1

### Expose
- **Form/Stance:** Combat Abilities
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 105
- **DMG Modifier:** -40%
- **CRIT Modifier:** 6.5%

**Effects:**
- Bypass/Remove Stealth
- +10% Crits Received (140% base, 3 rds)
- -8 SPD (140% base, 4 rds)

**Self Effects:**
- Back 1

### Captivate
- **Form/Stance:** Combat Abilities
- **Usable Ranks:** 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 2, 3
- **ACC:** 105
- **DMG Modifier:** -25%
- **CRIT Modifier:** 8%

**Effects:**
- +60% DMG vs Marked
- Blight (140% base) 5 pts/rd for 3 rds

**Self Effects:**
- None listed

### Serpent Sway
- **Form/Stance:** Combat Abilities
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Self
- **Target Ranks:** N/A
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- Forward 1 2 Blocks
- +4 SPD (4 rds)

**Self Effects:**
- Forward 1 2 Blocks
- +1 SPD (4 rds)

---

# Vestal

## Resolve Level 6 Attributes

| Attribute | Value |
|---|---:|
| MAX HP | 44 |
| DODGE | 20 |
| SPD | 6 |
| CRIT | 5 |
| DMG | 7-14 |
| Crit Bonus Buff | +25% Healing Skills |
| Movement | 1 forwards, 1 backwards. |

## Resistances

| Resistance | Value |
|---|---:|
| Stun Resist | 90% |
| Blight Resist | 90% |
| Bleed Resist | 90% |
| Debuff Resist | 90% |
| Move Resist | 90% |
| Disease Resist | 30% |
| Trap Resist | 70% |
| Deathblow Resist | 67% (base; not scaled) |

## Combat Skills (Rank 5)

### Mace Bash
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2
- **ACC:** 105
- **DMG Modifier:** +0%
- **CRIT Modifier:** 4%

**Effects:**
- +35% DMG vs Unholy

**Self Effects:**
- None listed

### Judgement
- **Usable Ranks:** 1, 2
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 105
- **DMG Modifier:** -25%
- **CRIT Modifier:** 9%

**Effects:**
- None listed

**Self Effects:**
- Heal 5

### Dazzling Light
- **Usable Ranks:** 1, 2, 3
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 110
- **DMG Modifier:** -75%
- **CRIT Modifier:** 9%

**Effects:**
- Torch +6
- Stun (140% base)

**Self Effects:**
- None listed

### Divine Grace
- **Usable Ranks:** 1, 2
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- 8-9

**Self Effects:**
- None listed

### Divine Comfort
- **Usable Ranks:** 1, 2, 3
- **Target Side:** Ally
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** N/A
- **DMG Modifier:** N/A
- **CRIT Modifier:** N/A

**Effects:**
- 4-5

**Self Effects:**
- None listed

### Illumination
- **Usable Ranks:** 2, 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3, 4
- **ACC:** 110
- **DMG Modifier:** -75%
- **CRIT Modifier:** N/A

**Effects:**
- Bypass/Remove Stealth
- Torch +10
- -30 DODGE (140% base, 4 rds)

**Self Effects:**
- None listed

### Hand of Light
- **Usable Ranks:** 3, 4
- **Target Side:** Enemy
- **Target Ranks:** 1, 2, 3
- **ACC:** 105
- **DMG Modifier:** -50%
- **CRIT Modifier:** 5%

**Effects:**
- +35% DMG vs Unholy

**Self Effects:**
- +10 ACC
- +35% DMG (4 rds)
