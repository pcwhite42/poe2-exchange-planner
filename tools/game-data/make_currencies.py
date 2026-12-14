#!/usr/bin/env python3
"""Build data/currencies.json from tables read out of the game files.

The tables come from dump.mjs (read-only; run it from a scratch folder, never inside the game install):
    node tools/game-data/dump.mjs <work> CurrencyExchange CurrencyExchangeCategories CurrencyItems \
        BaseItemTypes ItemVisualIdentity CurrencyStashTabLayout AbyssStashTabLayout BreachStashTabLayout \
        EssenceStashTabLayout DeliriumStashTabLayout RitualStashTabLayout SocketableStashTabLayout \
        SocketableStashTabSubGroup
    python -I tools/game-data/make_currencies.py <work>/raw data/currencies.json [icon-paths.json]

What it keeps:
  currencies: every Currency Exchange item in the "Currency" category, plus every exchange item that has
  a slot in one of the stash tabs below:
    id      the item's metadata path (the same id GGG's exchange history uses)
    name    English name
    group   the exchange's sub-category (or category)
    fee     gold per unit when you ask for this item on the exchange (CurrencyExchange.GoldPurchaseFee)
    tier    "", "greater" or "perfect"
    tab     where it sits in the currency stash tab (x, y, size, style), or null
    home    the stash tab (layout id) it lives in
    icon    icon file name in data/icons/ (from the item's art)
  layouts: each stash tab (and each page of the Runes tab), in the game's own layout units:
    id, name, size [w, h] (the box around its slots), slots [{ id, x, y, w, h, style, hide }]
    hide: the game hides this slot while it's empty, so its frame can't be used to find the tab.

The optional third argument writes { item id: art path } for every item, for get-files.mjs.
"""
import json
import os
import sys

# (layout id, name, table, page of SocketableStashTabLayout or None)
LAYOUTS = [
    ('currency', 'Currency', 'CurrencyStashTabLayout', None),
    ('abyss', 'Abyss', 'AbyssStashTabLayout', None),
    ('breach', 'Breach', 'BreachStashTabLayout', None),
    ('essence', 'Essence', 'EssenceStashTabLayout', None),
    ('delirium', 'Delirium (liquids)', 'DeliriumStashTabLayout', None),
    ('ritual', 'Ritual (omens)', 'RitualStashTabLayout', None),
    ('runes', 'Runes', 'SocketableStashTabLayout', 0),
    ('runes-kalguuran', 'Kalguuran Runes', 'SocketableStashTabLayout', 1),
    ('soul-cores', 'Soul Cores', 'SocketableStashTabLayout', 2),
    ('idols', 'Idols', 'SocketableStashTabLayout', 3),
    ('augments', 'Ancient Augments', 'SocketableStashTabLayout', 4),
]


def load(folder, name):
    with open(os.path.join(folder, name + '.json'), encoding='utf-8') as f:
        return json.load(f)


def slot_of(table, r):
    """One layout row as { item, x, y, size, width, height, style, hide }. BreachStashTabLayout's
    position columns have no names in the schema; checked against a screenshot of the tab."""
    if table == 'BreachStashTabLayout':
        return dict(item=r['BaseItemType'], x=r['_u2'], y=r['_u3'], size=r['_u4'], width=r['_u7'],
                    height=r['_u8'], style=r['SlotStyle'], hide=bool(r['_u9']))
    hide = bool(r['HideIfEmpty']) if 'HideIfEmpty' in r else not r.get('ShowIfEmpty', True)
    return dict(item=r['StoredItem'], x=r['XOffset'], y=r['YOffset'], size=r['SlotSize'], width=r['Width'],
                height=r['Height'], style=r.get('SlotStyle') or 0, hide=hide)


def main(raw, out, paths_out=None):
    cx = load(raw, 'CurrencyExchange')
    cats = load(raw, 'CurrencyExchangeCategories')
    bit = load(raw, 'BaseItemTypes')
    ivi = load(raw, 'ItemVisualIdentity')
    onx = {r['Item']: r for r in cx if isinstance(r['Item'], int)}

    layouts, homes, cur_pos = [], {}, {}
    for lid, lname, table, page in LAYOUTS:
        rows = load(raw, table)
        if page is not None:
            rows = [r for r in rows if r['SubGroup'] == page]
        slots = []
        for r in rows:
            s = slot_of(table, r)
            if not isinstance(s['item'], int) or s['item'] not in onx:
                continue                      # empty decoration slots, and items the exchange doesn't take
            item = bit[s['item']]
            slots.append({'id': item['Id'], 'x': s['x'], 'y': s['y'], 'w': s['size'] * s['width'],
                          'h': s['size'] * s['height'], 'style': s['style'], 'hide': s['hide']})
            homes.setdefault(s['item'], lid)
            if lid == 'currency':
                cur_pos[s['item']] = s
        if not slots:
            continue
        shown = [s for s in slots if not s['hide']] or slots
        size = [max(s['x'] + s['w'] for s in shown), max(s['y'] + s['h'] for s in shown)]
        layouts.append({'id': lid, 'name': lname, 'size': size, 'slots': slots})

    items, art, used_names = [], {}, {}
    for r in cx:
        i = r['Item']
        if not isinstance(i, int):
            continue
        cat = cats[r['Category']]['Id'] if isinstance(r['Category'], int) else ''
        if cat != 'Currency' and i not in homes:
            continue
        b = bit[i]
        name = b['Name']
        tier = 'greater' if name.startswith('Greater ') else 'perfect' if name.startswith('Perfect ') else ''
        v = b.get('ItemVisualIdentity')
        dds = ivi[v]['DDSFile'] if isinstance(v, int) else ''
        icon = ''
        if dds:
            base = os.path.splitext(os.path.basename(dds))[0]
            # Different art can share a file name in different folders: keep the names apart.
            folder = os.path.basename(os.path.dirname(dds))
            icon = base if used_names.get(base, dds) == dds else folder + '-' + base
            used_names.setdefault(base, dds)
            icon += '.webp'
            art[b['Id']] = dds
        p = cur_pos.get(i)
        items.append({
            'id': b['Id'],
            'name': name,
            'group': cats[r['SubCategory']]['Id'] if isinstance(r['SubCategory'], int) else cat,
            'fee': r['GoldPurchaseFee'],
            'tier': tier,
            'tab': {'x': p['x'], 'y': p['y'], 'size': p['size'], 'style': p['style']} if p else None,
            'home': homes.get(i, 'currency'),
            'icon': icon,
            'league': bool(r['EnabledInChallengeLeague']),
        })
    data = {
        'about': 'Currency Exchange items from the currency stash tab and the Abyss, Breach, Essence, Delirium, '
                 'Ritual and Runes tabs, read from the Path of Exile 2 game files.',
        'source': 'Tables CurrencyExchange, CurrencyExchangeCategories, BaseItemTypes, ItemVisualIdentity and the '
                  'stash tab layouts: ' + ', '.join(sorted({t for _, _, t, _ in LAYOUTS})),
        'layouts': layouts,
        'currencies': items,
    }
    with open(out, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=1, ensure_ascii=False)
    print(f'{len(items)} items, {len(layouts)} tab layouts -> {out}')
    for lay in layouts:
        print(f"  {lay['id']:16} {len(lay['slots']):3} slots, size {lay['size']}")
    if paths_out:
        with open(paths_out, 'w', encoding='utf-8') as f:
            json.dump(art, f, indent=1)


if __name__ == '__main__':
    main(*sys.argv[1:4])
