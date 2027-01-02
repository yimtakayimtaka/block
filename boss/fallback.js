// copy of data/bosses.json for file:// (tools/sync-bosses-fallback.js)
window.BOSS_DATA_FALLBACK = {
 "version": 1,
 "bosses": [
  {
   "id": "training_boar",
   "name": "Training Boar",
   "model": "pig",
   "scale": 2.2,
   "hp": 100,
   "stompDamage": 20,
   "contact": 0,
   "arena": "boss_arena",
   "talk": "",
   "introScene": "",
   "winScene": "",
   "loseScene": "",
   "winCode": "",
   "loseCode": "",
   "stationary": false,
   "blocks": "",
   "reactions": [],
   "parts": [],
   "lives": 0,
   "end": {
    "hpPct": 0,
    "time": 0
   },
   "exp": 60,
   "patterns": [
    {
     "id": "easy",
     "name": "Easy charge",
     "steps": [
      {
       "type": "charge",
       "times": 1,
       "warn": 1.2,
       "recover": 0.6,
       "warnAnim": "shake",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "distance": 4,
       "speed": 9,
       "width": 1.6,
       "damage": 15
      },
      {
       "type": "tired",
       "times": 1,
       "warn": 0,
       "recover": 0.3,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "any",
       "hurtRecover": "none",
       "say": "",
       "duration": 4
      }
     ]
    },
    {
     "id": "hard",
     "name": "Charge and spin",
     "steps": [
      {
       "type": "charge",
       "times": 1,
       "warn": 1.2,
       "recover": 0.6,
       "warnAnim": "shake",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "distance": 4,
       "speed": 11,
       "width": 1.6,
       "damage": 15
      },
      {
       "type": "spin",
       "times": 1,
       "warn": 0.8,
       "recover": 0.5,
       "warnAnim": "shake",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "radius": 2.5,
       "duration": 1.2,
       "damage": 15
      },
      {
       "type": "tired",
       "times": 1,
       "warn": 0,
       "recover": 0.3,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "any",
       "hurtRecover": "none",
       "say": "",
       "duration": 3
      }
     ]
    }
   ],
   "stages": [
    {
     "name": "Warming up",
     "order": "sequence",
     "patterns": [
      {
       "id": "easy",
       "times": 1
      }
     ],
     "until": {
      "hpBelow": 50,
      "time": 0,
      "loops": 0
     },
     "speed": 1,
     "power": 1,
     "model": "",
     "scale": 0,
     "scene": "",
     "say": ""
    },
    {
     "name": "Angry",
     "order": "sequence",
     "patterns": [
      {
       "id": "hard",
       "times": 1
      }
     ],
     "until": {
      "hpBelow": 0,
      "time": 0,
      "loops": 0
     },
     "speed": 1.15,
     "power": 1,
     "model": "",
     "scale": 0,
     "scene": "",
     "say": "Now I mean it!"
    }
   ]
  },
  {
   "id": "ember_bull",
   "name": "Ember Bull",
   "model": "cow",
   "scale": 2.2,
   "hp": 260,
   "stompDamage": 25,
   "contact": 0,
   "arena": "boss_arena",
   "talk": "<talk n\\So, <hro>. You want to get past me?\\<t>\n<talk n\\Watch my feet, and do not stand still.\\<t>\n<E>",
   "introScene": "",
   "winScene": "",
   "loseScene": "",
   "winCode": "",
   "loseCode": "",
   "stationary": false,
   "blocks": "",
   "reactions": [],
   "parts": [],
   "lives": 3,
   "end": {
    "hpPct": 0,
    "time": 0
   },
   "exp": 250,
   "patterns": [
    {
     "id": "charges",
     "name": "Double charge",
     "steps": [
      {
       "type": "charge",
       "times": 2,
       "warn": 1.1,
       "recover": 0.6,
       "warnAnim": "shake",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "distance": 7,
       "speed": 12,
       "width": 1.6,
       "damage": 25
      },
      {
       "type": "tired",
       "times": 1,
       "warn": 0,
       "recover": 0.3,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "any",
       "hurtRecover": "none",
       "say": "",
       "duration": 3.5
      }
     ]
    },
    {
     "id": "stomper",
     "name": "Ripples",
     "steps": [
      {
       "type": "guard",
       "times": 1,
       "warn": 0,
       "recover": 0,
       "warnAnim": "shake",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "duration": 1.5,
       "turn": 4
      },
      {
       "type": "ripple",
       "times": 2,
       "warn": 0.9,
       "recover": 0.4,
       "warnAnim": "hop",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "radius": 10,
       "speed": 6,
       "damage": 20
      },
      {
       "type": "tired",
       "times": 1,
       "warn": 0,
       "recover": 0.3,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "any",
       "hurtRecover": "none",
       "say": "",
       "duration": 3
      }
     ]
    },
    {
     "id": "bombard",
     "name": "Bombardment",
     "steps": [
      {
       "type": "throw",
       "times": 1,
       "warn": 0.8,
       "recover": 0.5,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "count": 3,
       "gap": 0.7,
       "speed": 9,
       "damage": 20,
       "item": "stone"
      },
      {
       "type": "lob",
       "times": 1,
       "warn": 0.8,
       "recover": 0.6,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "count": 3,
       "gap": 0.6,
       "flight": 1.3,
       "radius": 2.2,
       "damage": 25,
       "item": "stone"
      },
      {
       "type": "tired",
       "times": 1,
       "warn": 0,
       "recover": 0.3,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "any",
       "hurtRecover": "none",
       "say": "",
       "duration": 3
      }
     ]
    },
    {
     "id": "inferno",
     "name": "Inferno",
     "steps": [
      {
       "type": "zone",
       "times": 1,
       "warn": 1.5,
       "recover": 0.6,
       "warnAnim": "flash",
       "hurtWarn": "back",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "BURN!",
       "areas": 3,
       "radius": 2,
       "damage": 25,
       "spell": "fire",
       "aim": "player"
      },
      {
       "type": "fall",
       "times": 1,
       "warn": 0.3,
       "recover": 0.6,
       "warnAnim": "hop",
       "hurtWarn": "none",
       "hurtAct": "stomp",
       "hurtRecover": "none",
       "say": "",
       "retreat": 2,
       "duration": 4
      }
     ]
    },
    {
     "id": "rage",
     "name": "Rage",
     "steps": [
      {
       "type": "chase",
       "times": 1,
       "warn": 0.8,
       "recover": 1.2,
       "warnAnim": "hop",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "back",
       "say": "",
       "duration": 5,
       "speed": 3.6,
       "damage": 20
      },
      {
       "type": "blast",
       "times": 1,
       "warn": 1.3,
       "recover": 0.6,
       "warnAnim": "flash",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "radius": 4,
       "damage": 30
      },
      {
       "type": "spin",
       "times": 1,
       "warn": 0.8,
       "recover": 0.5,
       "warnAnim": "shake",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "radius": 3,
       "duration": 1.2,
       "damage": 20
      },
      {
       "type": "tired",
       "times": 1,
       "warn": 0,
       "recover": 0.3,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "any",
       "hurtRecover": "none",
       "say": "",
       "duration": 3
      }
     ]
    }
   ],
   "stages": [
    {
     "name": "Stage 1",
     "order": "sequence",
     "patterns": [
      {
       "id": "charges",
       "times": 1
      },
      {
       "id": "stomper",
       "times": 1
      }
     ],
     "until": {
      "hpBelow": 66,
      "time": 0,
      "loops": 0
     },
     "speed": 1,
     "power": 1,
     "model": "",
     "scale": 0,
     "scene": "",
     "say": ""
    },
    {
     "name": "Stage 2",
     "order": "sequence",
     "patterns": [
      {
       "id": "bombard",
       "times": 1
      },
      {
       "id": "charges",
       "times": 1
      }
     ],
     "until": {
      "hpBelow": 33,
      "time": 0,
      "loops": 0
     },
     "speed": 1.15,
     "power": 1.2,
     "model": "",
     "scale": 0,
     "scene": "",
     "say": ""
    },
    {
     "name": "Ember form",
     "order": "sequence",
     "patterns": [
      {
       "id": "inferno",
       "times": 1
      },
      {
       "id": "rage",
       "times": 1
      }
     ],
     "until": {
      "hpBelow": 0,
      "time": 0,
      "loops": 0
     },
     "speed": 1.25,
     "power": 1.3,
     "model": "horse",
     "scale": 2.4,
     "scene": "",
     "say": "The bull bursts into its ember form!"
    }
   ]
  },
  {
   "id": "stone_warden",
   "name": "Stone Warden",
   "model": "tile:stone",
   "scale": 2.4,
   "hp": 180,
   "stompDamage": 30,
   "contact": 5,
   "arena": "boss_arena",
   "talk": "",
   "introScene": "",
   "winScene": "",
   "loseScene": "",
   "winCode": "",
   "loseCode": "",
   "stationary": false,
   "blocks": "",
   "reactions": [],
   "parts": [],
   "lives": 0,
   "end": {
    "hpPct": 0,
    "time": 0
   },
   "exp": 180,
   "patterns": [
    {
     "id": "quarry",
     "name": "Quarry",
     "steps": [
      {
       "type": "smash",
       "times": 1,
       "warn": 0.8,
       "recover": 0.5,
       "warnAnim": "lunge",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "radius": 8,
       "size": 1,
       "damage": 15,
       "tile": ""
      },
      {
       "type": "grab",
       "times": 1,
       "warn": 1,
       "recover": 0.6,
       "warnAnim": "lunge",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "reach": 10,
       "flight": 1.2,
       "radius": 2,
       "damage": 30,
       "tile": "crate"
      },
      {
       "type": "lob",
       "times": 1,
       "warn": 0.8,
       "recover": 0.6,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "count": 2,
       "gap": 0.6,
       "flight": 1.3,
       "radius": 2.2,
       "damage": 25,
       "item": "stone"
      },
      {
       "type": "tired",
       "times": 1,
       "warn": 0,
       "recover": 0.3,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "any",
       "hurtRecover": "none",
       "say": "",
       "duration": 3
      }
     ]
    },
    {
     "id": "slam",
     "name": "Slam",
     "steps": [
      {
       "type": "blast",
       "times": 1,
       "warn": 1.3,
       "recover": 0.6,
       "warnAnim": "flash",
       "hurtWarn": "top",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "radius": 3.5,
       "damage": 30
      },
      {
       "type": "ripple",
       "times": 1,
       "warn": 1,
       "recover": 0.6,
       "warnAnim": "hop",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "radius": 8,
       "speed": 6,
       "damage": 20
      },
      {
       "type": "fall",
       "times": 1,
       "warn": 0.3,
       "recover": 0.6,
       "warnAnim": "hop",
       "hurtWarn": "none",
       "hurtAct": "stomp",
       "hurtRecover": "none",
       "say": "",
       "retreat": 1,
       "duration": 4
      }
     ]
    }
   ],
   "stages": [
    {
     "name": "Stone Warden",
     "order": "random",
     "patterns": [
      {
       "id": "slam",
       "times": 1
      },
      {
       "id": "quarry",
       "times": 1
      }
     ],
     "until": {
      "hpBelow": 0,
      "time": 0,
      "loops": 0
     },
     "speed": 1,
     "power": 1,
     "model": "",
     "scale": 0,
     "scene": "",
     "say": ""
    }
   ]
  },
  {
   "id": "thorn_queen",
   "name": "Thorn Queen",
   "model": "tile:leaves",
   "scale": 2.4,
   "hp": 260,
   "stompDamage": 20,
   "contact": 8,
   "arena": "boss_arena",
   "talk": "",
   "introScene": "",
   "winScene": "",
   "loseScene": "",
   "winCode": "",
   "loseCode": "",
   "stationary": false,
   "blocks": "",
   "reactions": [
    {
     "on": "fire",
     "count": 3,
     "within": 10,
     "faint": 3,
     "run": "",
     "parts": "faint",
     "cooldown": 6,
     "say": "Hot! Too hot..."
    },
    {
     "on": "hit",
     "count": 2,
     "within": 6,
     "faint": 0,
     "run": "gust",
     "parts": "",
     "cooldown": 9,
     "say": ""
    }
   ],
   "parts": [
    {
     "id": "thorn_vine",
     "x": -6,
     "z": 1
    },
    {
     "id": "thorn_vine",
     "x": 6,
     "z": 1
    }
   ],
   "lives": 0,
   "end": {
    "hpPct": 0,
    "time": 0
   },
   "exp": 250,
   "patterns": [
    {
     "id": "vines",
     "name": "Vines attack",
     "steps": [
      {
       "type": "signal",
       "times": 1,
       "warn": 0,
       "recover": 0.2,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "duration": 0.5,
       "part": "",
       "pattern": "",
       "order": "show"
      },
      {
       "type": "signal",
       "times": 1,
       "warn": 0,
       "recover": 0.2,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "Get them, my vines!",
       "duration": 0.5,
       "part": "",
       "pattern": "lash",
       "order": "run"
      },
      {
       "type": "wait",
       "times": 1,
       "warn": 0,
       "recover": 0,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "any",
       "hurtRecover": "none",
       "say": "",
       "duration": 5
      }
     ]
    },
    {
     "id": "lunge",
     "name": "Head lunges in and out",
     "steps": [
      {
       "type": "signal",
       "times": 1,
       "warn": 0,
       "recover": 0.2,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "duration": 0.5,
       "part": "",
       "pattern": "",
       "order": "hide"
      },
      {
       "type": "charge",
       "times": 1,
       "warn": 1.2,
       "recover": 0.6,
       "warnAnim": "shake",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "My turn!",
       "distance": 7,
       "speed": 9,
       "width": 1.6,
       "damage": 18
      },
      {
       "type": "tired",
       "times": 1,
       "warn": 0,
       "recover": 0.3,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "any",
       "hurtRecover": "none",
       "say": "",
       "duration": 3
      },
      {
       "type": "home",
       "times": 1,
       "warn": 0,
       "recover": 0.2,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "speed": 7,
       "duration": 3
      }
     ]
    },
    {
     "id": "pollen",
     "name": "Pollen rings",
     "steps": [
      {
       "type": "home",
       "times": 1,
       "warn": 0,
       "recover": 0.2,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "speed": 7,
       "duration": 3
      },
      {
       "type": "signal",
       "times": 1,
       "warn": 0,
       "recover": 0.2,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "duration": 0.5,
       "part": "",
       "pattern": "",
       "order": "hide"
      },
      {
       "type": "rings",
       "times": 1,
       "warn": 1.4,
       "recover": 3,
       "warnAnim": "flash",
       "hurtWarn": "none",
       "hurtAct": "any",
       "hurtRecover": "any",
       "say": "Find your way through!",
       "count": 3,
       "gap": 1.6,
       "radius": 13,
       "speed": 3.2,
       "opening": 75,
       "turn": 120,
       "spin": 0,
       "start": 90,
       "damage": 18,
       "angles": "",
       "sizes": "",
       "from": "player"
      },
      {
       "type": "signal",
       "times": 1,
       "warn": 0,
       "recover": 0.2,
       "warnAnim": "nod",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "",
       "duration": 0.5,
       "part": "",
       "pattern": "",
       "order": "show"
      }
     ]
    },
    {
     "id": "gust",
     "name": "Wind spin",
     "steps": [
      {
       "type": "blowback",
       "times": 1,
       "warn": 0.6,
       "recover": 0.4,
       "warnAnim": "spin",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "none",
       "say": "Stay back!",
       "radius": 9,
       "distance": 8,
       "speed": 14,
       "x": 0,
       "z": 8,
       "mode": "away"
      }
     ]
    }
   ],
   "stages": [
    {
     "name": "In bloom",
     "order": "sequence",
     "patterns": [
      {
       "id": "vines",
       "times": 1
      },
      {
       "id": "lunge",
       "times": 1
      }
     ],
     "until": {
      "hpBelow": 60,
      "time": 0,
      "loops": 0
     },
     "speed": 1,
     "power": 1,
     "model": "",
     "scale": 0,
     "scene": "",
     "say": ""
    },
    {
     "name": "Furious",
     "order": "sequence",
     "patterns": [
      {
       "id": "pollen",
       "times": 1
      },
      {
       "id": "vines",
       "times": 1
      },
      {
       "id": "lunge",
       "times": 1
      }
     ],
     "until": {
      "hpBelow": 0,
      "time": 0,
      "loops": 0
     },
     "speed": 1.15,
     "power": 1,
     "model": "",
     "scale": 0,
     "scene": "",
     "say": "Now you have made me angry!"
    }
   ]
  },
  {
   "id": "thorn_vine",
   "name": "Thorn Vine",
   "model": "tile:vines",
   "scale": 1.8,
   "hp": 80,
   "stompDamage": 10,
   "contact": 6,
   "arena": "boss_arena",
   "talk": "",
   "introScene": "",
   "winScene": "",
   "loseScene": "",
   "winCode": "",
   "loseCode": "",
   "stationary": true,
   "blocks": "",
   "reactions": [],
   "parts": [],
   "lives": 0,
   "end": {
    "hpPct": 0,
    "time": 0
   },
   "exp": 0,
   "patterns": [
    {
     "id": "rest",
     "name": "Sway",
     "steps": [
      {
       "type": "guard",
       "times": 1,
       "warn": 0,
       "recover": 0,
       "warnAnim": "shake",
       "hurtWarn": "none",
       "hurtAct": "any",
       "hurtRecover": "none",
       "say": "",
       "duration": 2,
       "turn": 4
      }
     ]
    },
    {
     "id": "lash",
     "name": "Lash",
     "steps": [
      {
       "type": "blast",
       "times": 1,
       "warn": 1.1,
       "recover": 2,
       "warnAnim": "flash",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "any",
       "say": "",
       "radius": 3.2,
       "damage": 14
      },
      {
       "type": "spin",
       "times": 1,
       "warn": 0.8,
       "recover": 1.5,
       "warnAnim": "shake",
       "hurtWarn": "none",
       "hurtAct": "none",
       "hurtRecover": "any",
       "say": "",
       "radius": 3,
       "duration": 1,
       "damage": 12
      }
     ]
    }
   ],
   "stages": [
    {
     "name": "Stage 1",
     "order": "sequence",
     "patterns": [
      {
       "id": "rest",
       "times": 1
      }
     ],
     "until": {
      "hpBelow": 0,
      "time": 0,
      "loops": 0
     },
     "speed": 1,
     "power": 1,
     "model": "",
     "scale": 0,
     "scene": "",
     "say": ""
    }
   ]
  }
 ]
};
window.BOSS_ARENA_FALLBACK = {"label":"Boss Arena","roomName":"boss_arena","mapBounds":{"minX":-15,"maxX":15,"minZ":-15,"maxZ":15},"cars":[],"swings":[],"slides":[],"traps":[],"collectibles":[],"blocks":[{"type":"spawn","x":0,"y":1,"z":8},{"type":"spawn","x":3,"y":1,"z":8},{"type":"spawn","x":-3,"y":1,"z":8},{"type":"spawn","x":6,"y":1,"z":8},{"type":"crate","x":-7,"y":1,"z":-3},{"type":"crate","x":7,"y":1,"z":-3},{"type":"crate","x":-8,"y":1,"z":6},{"type":"crate","x":8,"y":1,"z":6},{"type":"crate","x":-4,"y":1,"z":-10},{"type":"crate","x":4,"y":1,"z":-10},{"type":"wood","x":-11,"y":1,"z":-9},{"type":"wood","x":-11,"y":2,"z":-9},{"type":"wood","x":11,"y":1,"z":-9},{"type":"wood","x":11,"y":2,"z":-9},{"type":"wood","x":-11,"y":1,"z":9},{"type":"wood","x":-11,"y":2,"z":9},{"type":"wood","x":11,"y":1,"z":9},{"type":"wood","x":11,"y":2,"z":9}],"ranges":[{"type":"stone","xMin":-16,"xMax":16,"y":-1,"zMin":-16,"zMax":16},{"type":"grass","xMin":-16,"xMax":16,"y":0,"zMin":-16,"zMax":16},{"type":"building","xMin":-16,"xMax":16,"y":1,"zMin":-16,"zMax":-16},{"type":"building","xMin":-16,"xMax":16,"y":1,"zMin":16,"zMax":16},{"type":"building","xMin":-16,"xMax":-16,"y":1,"zMin":-15,"zMax":15},{"type":"building","xMin":16,"xMax":16,"y":1,"zMin":-15,"zMax":15},{"type":"building","xMin":-16,"xMax":16,"y":2,"zMin":-16,"zMax":-16},{"type":"building","xMin":-16,"xMax":16,"y":2,"zMin":16,"zMax":16},{"type":"building","xMin":-16,"xMax":-16,"y":2,"zMin":-15,"zMax":15},{"type":"building","xMin":16,"xMax":16,"y":2,"zMin":-15,"zMax":15}],"animals":[]};
