// Shared definition of every record type and its fields.
// Used by the browser (forms, lists) AND by the server (Word/PDF reports, spreadsheet),
// so there is exactly one place to change a field.

export const COMPANY = 'Paul Dinto Electrical Contractors, Inc.';

// Admin-editable dropdown lists (stored in the list_items table).
export const LISTS = {
  violation_category: 'Violation categories',
  injury_type: 'Injury / illness types (OSHA)',
  injury_description: 'Injury / illness descriptions',
  body_part: 'Parts of body',
  accident_type: 'Accident types',
  injury_source: 'Sources of injury',
  transport_issue: 'Transportation issues',
  other_type: 'Other incident types',
};

export const STATUSES = [
  { key: 'draft', label: 'Draft - needs finalizing' },
  { key: 'open', label: 'Open' },
  { key: 'in_progress', label: 'Corrective action in progress' },
  { key: 'closed', label: 'Closed' },
];

export const SEVERITIES = ['Low', 'Medium', 'High', 'Critical'];

export const YESNO = [true, false];

const injuryPeople = { key: 'involved', label: 'Employees indirectly involved', type: 'people', help: 'Witnesses or coworkers affected. Type a name and press Enter.' };

// field types: text, textarea, number, date, time, bool, check, select (list or options), multi (list), people, employee
export const KINDS = {
  observed_hazard: {
    label: 'Observed Hazard', group: 'safety', prefix: 'OBS', icon: 'eye',
    blurb: 'A safety hazard that was observed but did not result in a near miss or OSHA-recordable incident. Found during a safety audit or noticed by employees.',
    sections: [
      { title: 'Hazard details', fields: [
        { key: 'responsibleParty', label: 'Company / trade responsible', type: 'text', max: 120, help: 'Who created or controls the hazard.' },
        { key: 'exposed', label: 'Who was or could be exposed', type: 'text', max: 200 },
        { key: 'immediateAction', label: 'Immediate action taken', type: 'textarea', max: 500 },
        { key: 'notified', label: 'Person notified on site', type: 'text', max: 120 },
      ] },
    ],
  },
  near_miss: {
    label: 'Near Miss (No Injury)', group: 'safety', prefix: 'NM', icon: 'alert',
    blurb: 'An accident that did not result in serious injury, illness or damage. A person was not hurt and first aid was not administered.',
    sections: [
      { title: 'What happened', fields: [
        { key: 'potentialOutcome', label: 'What could have happened?', type: 'textarea', max: 500 },
        { key: 'responsibleParty', label: 'Company / trade involved', type: 'text', max: 120 },
        { key: 'immediateAction', label: 'Immediate action taken', type: 'textarea', max: 500 },
        { key: 'notified', label: 'Person notified on site', type: 'text', max: 120 },
      ] },
      { title: 'People', fields: [ injuryPeople ] },
    ],
  },
  minor_injury: {
    label: 'Minor Injury', group: 'safety', prefix: 'MI', icon: 'bandage',
    blurb: 'An accident that did not result in serious injury, illness or damage. A person was hurt, but not seriously enough to be logged as an OSHA recordable incident.',
    sections: [
      { title: 'Employee', fields: [ { key: 'employee_id', label: 'Employee injured', type: 'employee' } ] },
      { title: 'Injury', fields: [
        { key: 'activityBefore', label: 'What was the employee doing just before the incident?', type: 'textarea', max: 255, help: 'Be specific about the activity, tools, equipment or material. No names or personal identifiers.' },
        { key: 'injuryDescription', label: 'What was the injury?', type: 'textarea', max: 255, help: 'The part of the body affected and how, e.g. "cut on left hand".' },
        { key: 'bodyPart', label: 'Part of body', type: 'multi', list: 'body_part' },
        { key: 'firstAid', label: 'First aid given', type: 'textarea', max: 500 },
        { key: 'takenToMedicalFacility', label: 'Was the employee taken to a medical facility?', type: 'bool' },
        { key: 'returnedToWork', label: 'Returned to work the same day?', type: 'bool' },
      ] },
      { title: 'People', fields: [ injuryPeople ] },
    ],
  },
  serious_injury: {
    label: 'Serious Injury (OSHA Recordable)', group: 'safety', prefix: 'SI', icon: 'cross', locationMax: 30,
    blurb: 'A serious work-related injury or illness that requires medical attention beyond first aid: loss of consciousness, days away from work, restricted work, or transfer to another job.',
    sections: [
      { title: 'Employee info displayed on OSHA forms', fields: [ { key: 'employee_id', label: 'Employee injured', type: 'employee', required: true } ] },
      { title: 'Physician or health care professional', fields: [
        { key: 'takenToMedicalFacility', label: 'Was the employee taken to a medical facility?', type: 'bool' },
        { key: 'facilityName', label: 'Facility name', type: 'text', max: 160 },
        { key: 'telemedicine', label: 'Was there a telemedicine consultation?', type: 'bool' },
      ] },
      { title: 'About the serious injury', fields: [
        { key: 'injuryType', label: 'Injury or illness type', type: 'select', list: 'injury_type' },
        { key: 'timeBeganWork', label: 'Time employee began work', type: 'time' },
        { key: 'timeOfEvent', label: 'Time of event', type: 'time' },
        { key: 'timeUndetermined', label: 'Time cannot be determined', type: 'check' },
        { key: 'activityBefore', label: 'What was the employee doing just before the incident occurred?', type: 'textarea', max: 255, help: 'Describe the activity and the tools, equipment or material in use. Do not include names, phone numbers or Social Security numbers.' },
        { key: 'injuryDescription', label: 'What was the injury?', type: 'textarea', max: 255, help: 'Be more specific than "hurt" or "sore": part of body and how it was affected.' },
        { key: 'objectSubstance', label: 'What object or substance directly harmed the employee?', type: 'textarea', max: 255, help: 'e.g. "concrete floor", "radial arm saw". Leave blank if it does not apply.' },
        { key: 'died', label: 'Did the employee die?', type: 'bool' },
        { key: 'summary300', label: 'Summary of event (appears on the 300 log)', type: 'textarea', max: 150 },
        { key: 'daysAway', label: 'Days away from work', type: 'number' },
        { key: 'daysRestricted', label: 'Days on job transfer or restriction', type: 'number' },
      ] },
      { title: 'Safety incident classification', fields: [
        { key: 'injuryDescriptionTags', label: 'Injury / illness description', type: 'multi', list: 'injury_description' },
        { key: 'bodyPart', label: 'Part of body', type: 'multi', list: 'body_part' },
        { key: 'accidentType', label: 'Accident type', type: 'multi', list: 'accident_type' },
        { key: 'injurySource', label: 'Source of injury', type: 'multi', list: 'injury_source' },
      ] },
      { title: 'Employees indirectly involved', fields: [ injuryPeople ] },
      { title: 'Insurance claim', fields: [
        { key: 'claimNumber', label: 'Insurance claim number', type: 'text', max: 80 },
        { key: 'claimDate', label: 'Insurance claim date', type: 'date' },
        { key: 'claimNotes', label: 'Insurance claim notes', type: 'textarea', max: 1000 },
      ] },
    ],
  },
  chemical_spill: {
    label: 'Chemical Spill', group: 'other', prefix: 'CS', icon: 'flask',
    blurb: 'An accident where one or more chemicals were spilled. Damage could or could not have occurred.',
    sections: [
      { title: 'Spill details', fields: [
        { key: 'chemical', label: 'Chemical / product', type: 'text', max: 160 },
        { key: 'quantity', label: 'Approximate quantity', type: 'text', max: 80 },
        { key: 'contained', label: 'Spill contained?', type: 'bool' },
        { key: 'cleanupActions', label: 'Cleanup actions', type: 'textarea', max: 800 },
        { key: 'sdsAvailable', label: 'Safety data sheet available?', type: 'bool' },
        { key: 'reportedToAgency', label: 'Reported to an agency?', type: 'bool' },
        { key: 'agencyDetails', label: 'Agency / report details', type: 'text', max: 200 },
        { key: 'damage', label: 'Damage or exposure', type: 'textarea', max: 500 },
      ] },
    ],
  },
  general_liability: {
    label: 'General Liability (Non-Employee Injury)', group: 'other', prefix: 'GL', icon: 'person',
    blurb: 'An injury that involved a non-employee on your organization\'s property.',
    sections: [
      { title: 'Injured person', fields: [
        { key: 'personName', label: 'Name', type: 'text', max: 120 },
        { key: 'personContact', label: 'Phone / email', type: 'text', max: 120 },
        { key: 'personType', label: 'Relationship to the job', type: 'text', max: 120, help: 'e.g. other trade, visitor, member of the public' },
        { key: 'injuryDescription', label: 'Injury', type: 'textarea', max: 500 },
        { key: 'treatment', label: 'Treatment / medical attention', type: 'textarea', max: 500 },
        { key: 'witnesses', label: 'Witnesses', type: 'textarea', max: 500 },
        { key: 'insuranceNotified', label: 'Insurance notified?', type: 'bool' },
        { key: 'claimNumber', label: 'Claim number', type: 'text', max: 80 },
      ] },
    ],
  },
  property_damage: {
    label: 'Property Damage', group: 'other', prefix: 'PD', icon: 'building',
    blurb: 'An accident that resulted in damage of property, at a job site or your facility. Normally involves damage to a physical structure or equipment like a forklift.',
    sections: [
      { title: 'Damage details', fields: [
        { key: 'propertyDamaged', label: 'Property or equipment damaged', type: 'text', max: 200 },
        { key: 'owner', label: 'Owner', type: 'text', max: 160 },
        { key: 'cause', label: 'Cause', type: 'textarea', max: 600 },
        { key: 'insuranceNotified', label: 'Insurance notified?', type: 'bool' },
        { key: 'claimNumber', label: 'Claim number', type: 'text', max: 80 },
      ] },
    ],
  },
  transportation: {
    label: 'Transportation', group: 'other', prefix: 'TR', icon: 'truck',
    blurb: 'Incidents related to delivering, receiving and pickup of goods.',
    sections: [
      { title: 'Transportation issue', fields: [
        { key: 'transportIssue', label: 'Issue', type: 'select', list: 'transport_issue' },
        { key: 'carrier', label: 'Carrier / vendor', type: 'text', max: 160 },
        { key: 'reference', label: 'PO / delivery / truck #', type: 'text', max: 80 },
        { key: 'loadDescription', label: 'Load description', type: 'textarea', max: 500 },
        { key: 'resolution', label: 'Resolution', type: 'textarea', max: 600 },
      ] },
    ],
  },
  vehicle_accident: {
    label: 'Vehicle Accident', group: 'other', prefix: 'VA', icon: 'car',
    blurb: 'An accident that involved one or more of your organization\'s vehicles, whether it was a car, truck, bus, etc.',
    sections: [
      { title: 'Vehicle accident details', fields: [
        { key: 'vehicleId', label: 'Vehicle / unit #', type: 'text', max: 80 },
        { key: 'driver', label: 'Driver', type: 'text', max: 120 },
        { key: 'otherParties', label: 'Other vehicles / parties involved', type: 'textarea', max: 800 },
        { key: 'policeReportNo', label: 'Police report #', type: 'text', max: 80 },
        { key: 'towed', label: 'Vehicle towed?', type: 'bool' },
        { key: 'injuriesInvolved', label: 'Injuries involved?', type: 'bool' },
        { key: 'atFault', label: 'At fault', type: 'select', options: ['Yes', 'No', 'Undetermined'] },
        { key: 'insuranceNotified', label: 'Insurance notified?', type: 'bool' },
        { key: 'claimNumber', label: 'Claim number', type: 'text', max: 80 },
      ] },
    ],
  },
  other_incident: {
    label: 'Other Incident', group: 'other', prefix: 'OT', icon: 'dots',
    blurb: 'An incident other than those above. The incident type list is customizable in Settings.',
    sections: [
      { title: 'Incident type', fields: [ { key: 'otherType', label: 'Other incident type', type: 'select', list: 'other_type' } ] },
    ],
  },
};

export const KIND_ORDER = ['observed_hazard', 'near_miss', 'minor_injury', 'serious_injury', 'chemical_spill', 'general_liability', 'property_damage', 'transportation', 'vehicle_accident', 'other_incident'];
export const GROUP_LABELS = { safety: 'Safety Incidents', other: 'Other Incidents' };

export const isInjuryKind = (k) => k === 'minor_injury' || k === 'serious_injury';

export function kindLabel(key) { return KINDS[key]?.label || key; }
export function statusLabel(key) { return STATUSES.find((s) => s.key === key)?.label || key; }
export function statusShort(key) {
  return { draft: 'Draft', open: 'Open', in_progress: 'In progress', closed: 'Closed' }[key] || key;
}

export function employeeName(e) {
  if (!e) return '';
  return [e.first_name, e.middle_name, e.last_name].filter(Boolean).join(' ');
}

export function fmtDate(v) {
  if (!v) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : String(v);
}

export function fmtTime(v) {
  if (!v) return '';
  const m = /^(\d{2}):(\d{2})/.exec(v);
  if (!m) return String(v);
  let h = +m[1];
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m[2]} ${ap}`;
}

export function fmtValue(field, value) {
  if (value === undefined || value === null || value === '') return '';
  switch (field.type) {
    case 'bool': return value === true ? 'Yes' : value === false ? 'No' : '';
    case 'check': return value ? 'Yes' : '';
    case 'date': return fmtDate(value);
    case 'time': return fmtTime(value);
    case 'multi':
    case 'people': return Array.isArray(value) ? value.join(', ') : String(value);
    default: return String(value);
  }
}

// Case numbers look like NM-26-0007
export function makeCaseNo(kind, id, date = new Date()) {
  const p = KINDS[kind]?.prefix || 'REC';
  return `${p}-${String(date.getFullYear()).slice(-2)}-${String(id).padStart(4, '0')}`;
}

// Fields shared by every record (stored in table columns, not in the data json).
export const CORE_LABELS = {
  project: 'Project',
  occurred_on: 'Date',
  occurred_time: 'Time',
  location_text: 'Where event occurred',
  title: 'Summary',
  description: 'Description',
  severity: 'Severity',
  tags: 'Violation categories',
  status: 'Status',
  reported_by: 'Reported by',
  reported_on: 'Reported on',
  corrective_action: 'Corrective action',
  corrective_due: 'Corrective action due',
  corrective_done: 'Corrective action completed',
  total_cost: 'Total cost (USD)',
  notes: 'Notes',
};

export const EMPLOYEE_FIELDS = [
  ['Name', (e) => employeeName(e)],
  ['Job title', (e) => e.job_title],
  ['Supervisor', (e) => e.supervisor],
  ['Hire date', (e) => fmtDate(e.hire_date)],
  ['Birth date', (e) => fmtDate(e.birth_date)],
  ['Gender', (e) => e.gender],
  ['Address', (e) => [e.street, [e.city, e.state].filter(Boolean).join(', '), e.zip].filter(Boolean).join(' ')],
];
