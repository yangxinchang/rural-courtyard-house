"""Air conditioner positions and short-run connection routes for design coordination only."""


def hvac_layout():
    units = []
    records = [
        ("AC-1", "客房", "front", (.98, 4.7, 2.75), (.27, 4.7, 1.0), "west"),
        ("AC-2", "起居室", "rear1", (1.0, 19.65, 2.75), (2.3, 25.25, .85), "west"),
        ("AC-3", "老人卧室", "rear1", (10.95, 17.65, 2.75), (14.65, 20.6, .85), "east_near"),
        ("AC-4", "主卧", "rear2", (1.0, 19.65, 6.05), (2.3, 25.25, 2.05), "west"),
        ("AC-5", "次卧", "rear2", (10.95, 18.6, 6.05), (14.65, 20.6, 2.05), "east_near"),
        ("AC-6", "家庭厅", "rear2", (7.62, 20.8, 6.05), (4.1, 25.25, 2.05), "north"),
        ("AC-7", "堂屋圆桌区", "rear1", (7.40, 23.80, 2.75), (5.9, 25.25, .85), "north"),
        ("AC-8", "厨房专用空调 / 凉霸", "front", (8.15, 2.80, 2.75), (11.65, 1.10, 1.0), "front_east"),
    ]
    for name, label, floor, indoor, outdoor, side in records:
        x, y, z = indoor
        ox, oy, oz = outdoor
        if side == "west" and floor == "front":
            refrigerant = [indoor, (.45, y, z), (.45, y, oz), outdoor]
            condensate = [(x, y, z - .15), (.35, y, z - .15), (.35, y, .16), (.35, .12, .12)]
        elif side == "front_east":
            refrigerant = [indoor, (11.55, y, z), (11.55, oy, z), (11.55, oy, oz), outdoor]
            condensate = [(x, y, z - .15), (11.52, y, z - .15), (11.52, oy, .18), (11.52, .12, .12)]
        elif side == "east_near":
            # Short-run routing to east exterior wall (~4.5-6m instead of 17m cross-building run).
            refrigerant = [indoor, (14.52, y, z), (14.52, oy, z), (14.52, oy, oz), outdoor]
            condensate = [(x, y, z - .15), (14.50, y, z - .15), (14.50, oy, z - .15),
                          (14.50, oy, .18), (14.50, 24.8, .18), (14.50, 28.6, .10)]
        elif side == "north":
            refrigerant = [indoor, (x, 24.55, z), (ox, 24.55, z), (ox, oy, z), outdoor]
            condensate = [(x, y, z - .15), (x, 24.55, z - .15), (x, 24.55, .18),
                          (6.9, 24.55, .18), (6.9, 24.8, .18), (6.9, 28.8, .10)]
        else:
            sx = .42
            refrigerant = [indoor, (sx, y, z), (sx, 24.8, z), (ox, 24.8, z), (ox, oy, z), outdoor]
            condensate = [(x, y, z - .15), (sx, y, z - .15), (sx, 24.8, z - .15),
                          (sx, 24.8, .18), (6.9, 24.8, .18), (6.9, 28.8, .10)]
        units.append(dict(id=name, label=label, floor=floor, indoor=indoor, outdoor=outdoor,
                          side=side, refrigerant=refrigerant, condensate=condensate))
    return dict(units=units, notes=[
        "室内机避开床头和直吹床位；新增堂屋圆桌区（AC-7）与前屋厨房防油烟专用空调/凉霸（AC-8）预留。",
        "东侧老人房（AC-3）与次卧（AC-5）外机就近移至东外墙支架，冷媒管由约17m缩短至约5m，冷凝水就近有组织排放。",
        "西侧与中段室外机（AC-2/4/6/7）集中在屋后西中段设备架，与化粪池分区布置；客房（AC-1）与厨房（AC-8）就近靠侧外墙。",
        "若外立面希望外机全部集中，建议后楼改用支持长配管的一拖多中央空调（带冷凝水提升泵）。",
        "冷媒管紫红色、冷凝水绿色；管线穿墙仅预留位置，不得穿承重梁柱，套管与防水封堵待深化。",
        "冷凝水单独收集至待定排水接点，不接化粪池、不滴在走廊楼梯；坡度、存水与接驳方式待现场设计。",
        "空调独立电源点位见电气示意（共8路），负荷、电源保护、线径及接地待专业校核。",
    ])
