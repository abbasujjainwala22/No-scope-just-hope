import type { Answer, Dimensions, RoomType, Severity } from '../types';

/**
 * Rule-based safety questions. Each one is explainable: it says why it matters,
 * how to fix it and which reference it comes from. References are US model codes
 * and agency guidance, given for orientation only: local codes vary.
 */
export interface Question {
  id: string;
  text: string;
  /** The answer that counts as a risk. */
  riskWhen: Exclude<Answer, 'unsure'>;
  severity: Severity;
  risk: string;
  why: string;
  fix: string;
  reference: string;
  /**
   * Smoke alarms outside bedrooms are judged per floor (one per level), not per
   * room, so a "no" here feeds the floor rule instead of raising its own risk.
   */
  floorRuleOnly?: boolean;
}

export const SMOKE_ALARM_IDS = ['smoke_alarm', 'smoke_alarm_near'];

const smokeAlarm = (severity: Severity, floorRuleOnly: boolean): Question => ({
  id: 'smoke_alarm',
  text: 'Is there a working smoke alarm in this room?',
  riskWhen: 'no',
  severity,
  risk: 'No smoke alarm in a sleeping room',
  why: 'Most fatal home fires start at night. An alarm in the room wakes people early enough to get out.',
  fix: 'Fit an interconnected smoke alarm on the ceiling and test it monthly.',
  reference: 'NFPA 72: smoke alarms in every sleeping room, outside sleeping areas and on every level.',
  floorRuleOnly,
});

const gfci = (where: string): Question => ({
  id: 'gfci',
  text: `Do the outlets near the ${where} have TEST/RESET buttons (GFCI)?`,
  riskWhen: 'no',
  severity: 'high',
  risk: `Outlets near the ${where} may not be shock-protected`,
  why: 'Water and electricity together are a leading cause of household electric shock.',
  fix: 'Have an electrician fit GFCI outlets or a GFCI breaker for this circuit.',
  reference: 'NEC 210.8: GFCI protection for receptacles near kitchen and bathroom sinks.',
});

const cords: Question = {
  id: 'cords',
  text: 'Are electrical cords kept out of walkways and not run under rugs?',
  riskWhen: 'no',
  severity: 'medium',
  risk: 'Cords in walkways or under rugs',
  why: 'Cords under rugs overheat unseen, and cords across walkways are a trip hazard.',
  fix: 'Re-route cords along walls, or add an outlet where it is needed.',
  reference: 'ESFI / CPSC home electrical safety guidance.',
};

export const QUESTIONS: Record<RoomType, Question[]> = {
  bedroom: [
    smokeAlarm('high', false),
    {
      id: 'egress_window',
      text: 'Is there a window that opens fully and is big enough to climb out of?',
      riskWhen: 'no',
      severity: 'high',
      risk: 'No emergency escape window',
      why: 'If the door is blocked by fire, a window is the only other way out of a bedroom.',
      fix: 'Make sure one window opens fully without tools; consider an escape ladder upstairs.',
      reference: 'IRC R310: emergency escape and rescue openings in sleeping rooms.',
    },
    {
      id: 'co_alarm',
      text: 'Is there a carbon monoxide alarm in or just outside this room?',
      riskWhen: 'no',
      severity: 'medium',
      risk: 'No carbon monoxide alarm near a sleeping area',
      why: 'CO has no smell. Homes with gas appliances, fireplaces or an attached garage need warning.',
      fix: 'Fit a CO alarm outside each sleeping area (a combined smoke/CO alarm is fine).',
      reference: 'IRC R315: CO alarms where there are fuel-burning appliances or an attached garage.',
    },
  ],
  kitchen: [
    gfci('sink'),
    {
      id: 'extinguisher',
      text: 'Is there a fire extinguisher within reach of the kitchen?',
      riskWhen: 'no',
      severity: 'medium',
      risk: 'No fire extinguisher in the kitchen',
      why: 'Cooking is the leading cause of home fires. A small fire is only small for a minute.',
      fix: 'Mount a multipurpose (ABC) extinguisher near the exit, away from the stove.',
      reference: 'NFPA 10 / USFA home fire safety guidance.',
    },
    {
      id: 'stove_clearance',
      text: 'Are towels, curtains and paper kept away from the stove?',
      riskWhen: 'no',
      severity: 'medium',
      risk: 'Flammable items near the stove',
      why: 'Towels and curtains near burners are a common way kitchen fires start.',
      fix: 'Keep a clear zone of about 1 m (3 ft) around the cooktop.',
      reference: 'USFA cooking fire safety guidance.',
    },
    {
      ...smokeAlarm('medium', true),
      id: 'smoke_alarm_near',
      text: 'Is there a smoke alarm just outside the kitchen?',
    },
  ],
  bathroom: [
    gfci('basin'),
    {
      id: 'grab_bar',
      text: 'Is there a grab bar or non-slip mat at the tub or shower?',
      riskWhen: 'no',
      severity: 'medium',
      risk: 'Slip risk at the tub or shower',
      why: 'Bathrooms are where most falls at home happen, especially for older adults.',
      fix: 'Add a non-slip mat and a properly anchored grab bar.',
      reference: 'CDC STEADI fall-prevention guidance.',
    },
    {
      id: 'ventilation',
      text: 'Is there a working exhaust fan or an opening window?',
      riskWhen: 'no',
      severity: 'low',
      risk: 'Poor bathroom ventilation',
      why: 'Trapped moisture leads to mould, which affects air quality and damages the building.',
      fix: 'Fit an extractor fan vented outside, or keep a window open after showers.',
      reference: 'IRC R303.3: bathrooms need a window or mechanical ventilation.',
    },
  ],
  living: [
    smokeAlarm('medium', true),
    cords,
    {
      id: 'anchored',
      text: 'Are tall furniture and the TV anchored to the wall?',
      riskWhen: 'no',
      severity: 'medium',
      risk: 'Unanchored furniture or TV',
      why: 'Tip-overs injure thousands of children every year.',
      fix: 'Use anti-tip straps or brackets on bookcases, dressers and TVs.',
      reference: 'CPSC Anchor It! campaign.',
    },
  ],
  stairs: [
    {
      id: 'handrail',
      text: 'Is there a sturdy handrail along the whole flight?',
      riskWhen: 'no',
      severity: 'high',
      risk: 'Stairs without a handrail',
      why: 'Stairs are the most common place for serious falls at home.',
      fix: 'Fit a continuous handrail on at least one side, ideally both.',
      reference: 'IRC R311.7.8: handrails on stairways with four or more risers.',
    },
    {
      id: 'stair_lighting',
      text: 'Can the stair light be switched on from both the top and the bottom?',
      riskWhen: 'no',
      severity: 'medium',
      risk: 'Stairs cannot be lit from both ends',
      why: 'People fall when they use stairs in the dark rather than walk to a switch.',
      fix: 'Add a two-way switch or motion-sensor lighting.',
      reference: 'IRC R303.7: stairway lighting with controls at top and bottom.',
    },
    {
      id: 'stair_clutter',
      text: 'Are the stairs free of loose items and loose rugs?',
      riskWhen: 'no',
      severity: 'medium',
      risk: 'Clutter or loose rugs on the stairs',
      why: 'Objects left on steps are a classic trip hazard.',
      fix: 'Keep steps clear and secure or remove loose runners.',
      reference: 'CDC STEADI fall-prevention guidance.',
    },
  ],
  hallway: [
    smokeAlarm('high', true),
    {
      id: 'hall_lighting',
      text: 'Is the hallway lit well enough to walk through at night?',
      riskWhen: 'no',
      severity: 'low',
      risk: 'Dark hallway at night',
      why: 'Night-time trips to the bathroom are a common cause of falls.',
      fix: 'Add a plug-in night light or a motion-sensor light.',
      reference: 'CDC STEADI fall-prevention guidance.',
    },
  ],
  garage: [
    {
      id: 'garage_co',
      text: 'Is there a CO alarm in the home near the door to the garage?',
      riskWhen: 'no',
      severity: 'high',
      risk: 'No CO alarm near the attached garage',
      why: 'Running cars and fuel-burning equipment can push carbon monoxide into the house.',
      fix: 'Fit a CO alarm inside the home near the garage door and outside bedrooms.',
      reference: 'IRC R315: CO alarms in homes with an attached garage.',
    },
    {
      id: 'fuel_storage',
      text: 'Are fuels and chemicals in closed containers away from heat?',
      riskWhen: 'no',
      severity: 'medium',
      risk: 'Fuels or chemicals stored unsafely',
      why: 'Fuel vapour can ignite from a water heater or a spark.',
      fix: 'Use approved containers and store them away from appliances with pilot lights.',
      reference: 'NFPA 30 / USFA garage safety guidance.',
    },
    {
      id: 'self_closing',
      text: 'Does the door from the garage into the house close by itself?',
      riskWhen: 'no',
      severity: 'low',
      risk: 'Garage door into the house is not self-closing',
      why: 'A closed door slows fire and fumes from reaching living space.',
      fix: 'Fit self-closing hinges or a door closer.',
      reference: 'IRC R302.5.1: self-closing doors between garage and dwelling.',
    },
  ],
  other: [smokeAlarm('medium', true), cords],
};

export const questionsFor = (type: RoomType) => QUESTIONS[type];

export const SEVERITY_PENALTY: Record<Severity, number> = { high: 15, medium: 8, low: 3 };

/** Rules driven by measured dimensions (only run once the scanner provides them). */
export interface DimensionFinding {
  id: string;
  severity: Severity;
  risk: string;
  why: string;
  fix: string;
  reference: string;
}

const HABITABLE: RoomType[] = ['bedroom', 'living', 'kitchen', 'hallway'];

export function dimensionFindings(type: RoomType, d: Dimensions, answers: Record<string, Answer>): DimensionFinding[] {
  const out: DimensionFinding[] = [];
  if (HABITABLE.includes(type) && d.height < 2.13) {
    out.push({
      id: 'low_ceiling',
      severity: 'low',
      risk: 'Ceiling lower than the usual minimum',
      why: 'Low ceilings in living space raise head-strike risk and can affect smoke spread and escape.',
      fix: 'Check that the measurement is right; if so, confirm it with a local building inspector.',
      reference: 'IRC R305.1: minimum 7 ft (2.13 m) ceiling height in habitable rooms.',
    });
  }
  if (type === 'bedroom' && d.length * d.width < 6.5) {
    out.push({
      id: 'small_bedroom',
      severity: 'low',
      risk: 'Bedroom smaller than the usual minimum',
      why: 'Very small sleeping rooms often lack a proper escape route and ventilation.',
      fix: 'Check the measurement; consider using the room for something other than sleeping.',
      reference: 'IRC R304.1: habitable rooms at least 70 sq ft (6.5 m²).',
    });
  }
  if (type === 'bedroom' && d.windows === 0 && answers.egress_window !== 'no') {
    out.push({
      id: 'no_window',
      severity: 'high',
      risk: 'Bedroom has no window',
      why: 'Without a window, the door is the only way out of the room in a fire.',
      fix: 'Avoid using a windowless room as a bedroom.',
      reference: 'IRC R310: emergency escape and rescue openings in sleeping rooms.',
    });
  }
  return out;
}
