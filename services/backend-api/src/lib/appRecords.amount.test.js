'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pickAmountFromRaw, buildLiveRecordRows, serializeRecordItem, overlayTravelPlacesFromItems, travelPlaceFieldsFromRaw, travelDetailFieldsFromRaw, emsDetailFieldsFromRaw, emsSplitsFromRaw, normalizeTravelExpenseAmounts } = require('./appRecords');

test('solar request id uses the claim number instead of the numeric sequence', () => {
  const rows = buildLiveRecordRows([{
    _id: 'PkEg_a0HNOCS',
    _process_id: 'Technician_Reimbursement__YTLM',
    _request_number: 664,
    Claim_No: 'SOL-RRIL-FY26-014',
    Name: 'Bazullah Office',
  }], 'Solar_Site_Expense_Governance_Syst_A00');
  assert.equal(rows[0].request_id, 'SOL-RRIL-FY26-014');
});

test('solar request id keeps the sequence when no claim number is stored', () => {
  const rows = buildLiveRecordRows([{
    _id: 'PkEg_a0HNOCS',
    _process_id: 'Technician_Reimbursement__YTLM',
    _request_number: 664,
    Name: 'Bazullah Office',
  }], 'Solar_Site_Expense_Governance_Syst_A00');
  assert.equal(rows[0].request_id, '664');
});

test('pickAmountFromRaw reads travel advance Final_amount', () => {
  assert.equal(pickAmountFromRaw({ Final_amount: 3000 }), 3000);
  assert.equal(pickAmountFromRaw({ advance_amount_in_number: '3000' }), 3000);
});

test('pickAmountFromRaw prefers a positive claim over a zero Total_Amount', () => {
  assert.equal(pickAmountFromRaw({
    Total_Claimable_Amount: 0,
    Total_Raised_Amount: 2105.78,
    Final_Bill_Amount: 125,
    Total_Amount: 0,
  }), 2105.78);
});

test('pickAmountFromRaw parses INR strings and nested v', () => {
  assert.equal(pickAmountFromRaw({ Ticker_Fare: '2000 INR' }), 2000);
  assert.equal(pickAmountFromRaw({ Amount: { v: 601 } }), 601);
  assert.equal(pickAmountFromRaw({ FS_Booking_Amount: 45312 }), 45312);
});

test('travel request booking amount uses Booking Amount, not total fare', () => {
  const rows = buildLiveRecordRows([{
    _id: 'PkEjrL6Mj96S',
    _process_id: 'Travel_Management_A02',
    Name: 'TRB-RIL_RMC-FY26-009',
    Booking_Amount_1: '10820 INR',
    FS_Booking_Amount_1: 19783,
    FS_Total_Fare_1: 11957,
    _status: 'InProgress',
  }, {
    _id: 'ash1',
    _process_id: 'Travel_Management_A02',
    Name: 'TRB-RIL_Ash Handling-FY26-009',
    Booking_Amount_1: '10820 INR',
    _status: 'Completed',
  }], 'Expense_and_Travel_Management_A00');
  assert.equal(rows[0].amount, 10820);
  assert.equal(rows[1].amount, 10820);

  const overlay = overlayTravelPlacesFromItems(
    [{ id: 'PkEjrL6Mj96S', process_id: 'Travel request', amount: 11957 }],
    [{
      _id: 'PkEjrL6Mj96S',
      Booking_Amount_1: '10820 INR',
      FS_Booking_Amount_1: 19783,
      FS_Total_Fare_1: 11957,
    }],
    'Expense_and_Travel_Management_A00',
  );
  assert.equal(overlay[0].amount, 10820);
});

test('pickAmountFromRaw returns null when no amount field exists', () => {
  assert.equal(pickAmountFromRaw({ Title: 'Trip' }), null);
  assert.equal(pickAmountFromRaw(null), null);
});

test('travel records keep from/to/departure/trip on the API row', () => {
  const appId = 'Expense_and_Travel_Management_A00';
  const rows = buildLiveRecordRows([{
    _id: 'abc',
    _process_id: 'Travel_Management_A02',
    Request_ID: 'TRReq-1',
    Boarding_from: 'Chennai (MAA)',
    Destination_to_1: 'New Delhi (DEL)',
    Departure_Date: '2026-10-23',
    OnewayRound_tripNot_applicable: 'One Way',
    _status: 'InProgress',
    _created_at: '2026-10-01T10:00:00Z',
  }], appId);
  assert.equal(rows[0].from_city, 'Chennai (MAA)');
  assert.equal(rows[0].to_city, 'New Delhi (DEL)');
  assert.equal(rows[0].trip_type, 'One Way');
  assert.match(String(rows[0].departure_date), /^2026-10-23/);
  const api = serializeRecordItem(rows[0]);
  assert.equal(api.from_city, 'Chennai (MAA)');
  assert.equal(api.to_city, 'New Delhi (DEL)');
  assert.equal(api.trip_type, 'One Way');
  assert.match(String(api.departure_date), /^2026-10-23/);
});

test('travel request id prefers TRE-VRPL_Wind-FY26-014 over a numeric Request_ID', () => {
  const rows = buildLiveRecordRows([{
    _id: 'abc',
    _process_id: 'Travel_Management_A02',
    Request_ID: 325,
    Name: 'TRE-VRPL_Wind-FY26-014',
    _status: 'InProgress',
  }], 'Expense_and_Travel_Management_A00');
  assert.equal(rows[0].request_id, 'TRE-VRPL_Wind-FY26-014');
});

test('travel request id reads a nested formulated number', () => {
  const rows = buildLiveRecordRows([{
    _id: 'abc',
    _process_id: 'Travel_Management_A02',
    Request_ID: '324',
    Column_Request: { Name: 'TRE-VRPL_Wind-FY26-013' },
    _status: 'InProgress',
  }], 'Expense_and_Travel_Management_A00');
  assert.equal(rows[0].request_id, 'TRE-VRPL_Wind-FY26-013');
});

test('normalizeTravelExpenseAmounts requires raised and clamps claim', () => {
  assert.deepEqual(normalizeTravelExpenseAmounts(undefined, 500), {
    raised_amount: undefined, claimed_amount: undefined, amount: undefined,
  });
  assert.deepEqual(normalizeTravelExpenseAmounts(3911, 2391), {
    raised_amount: 3911, claimed_amount: 2391, amount: 2391,
  });
  assert.deepEqual(normalizeTravelExpenseAmounts(2000, 5000), {
    raised_amount: 2000, claimed_amount: 2000, amount: 2000,
  });
});

test('travel expense live rows use claim for amount, not raised', () => {
  const appId = 'Expense_and_Travel_Management_A00';
  const rows = buildLiveRecordRows([{
    _id: 'exp1',
    _process_id: 'Expense_Management_A00',
    Request_ID: 'Exp-1',
    Total_Raised_Amount: 3911,
    Claimed_Amount: 2391,
    _status: 'InProgress',
    _created_at: '2026-10-01T10:00:00Z',
  }, {
    _id: 'exp2',
    _process_id: 'Expense_Management_A00',
    Request_ID: 'Exp-2',
    Claimed_Amount: 900,
    _status: 'InProgress',
    _created_at: '2026-10-01T10:00:00Z',
  }, {
    _id: 'exp3',
    _process_id: 'Expense_Management_A00',
    Request_ID: 'Exp-3',
    Total_Raised_Amount: 1000,
    Claimed_Amount: 2500,
    _status: 'InProgress',
    _created_at: '2026-10-01T10:00:00Z',
  }], appId);
  assert.equal(rows[0].raised_amount, 3911);
  assert.equal(rows[0].claimed_amount, 2391);
  assert.equal(rows[0].amount, 2391);
  assert.equal(rows[1].raised_amount, undefined);
  assert.equal(rows[1].amount, undefined);
  assert.equal(rows[2].amount, 1000);
  assert.equal(rows[2].claimed_amount, 1000);
});

test('travel details skip empty and Kissflow instance linked ids', () => {
  const booking = travelDetailFieldsFromRaw({
    Purpose_of_Travel: 'Sales meet',
    Travel_Mode: 'Air',
    Number_of_Travel_days: 3,
    Travel_Request_ID: 'TRReq-1',
    FS_Airline_Name: 'IndiGo',
    FS_Flight_Number: '479',
    Designation: 'Engineer',
  }, 'TRReq-1');
  assert.equal(booking.purpose, 'Sales meet');
  assert.equal(booking.travel_mode, 'Air');
  assert.equal(booking.travel_days, 3);
  assert.equal(booking.linked_request_id, undefined);
  assert.equal(booking.airline, 'IndiGo');

  const advance = travelDetailFieldsFromRaw({
    Travel_Request_ID: 'TRReq-Refex-FY26-019',
    Travel_Advance_Claim_Status: 'Not Deducted',
    Remarks: 'Koppal site visit',
  }, 'AD- 051');
  assert.equal(advance.linked_request_id, 'TRReq-Refex-FY26-019');
  assert.equal(advance.advance_claim_status, 'Not Deducted');
  assert.equal(advance.purpose, undefined);

  const expense = travelDetailFieldsFromRaw({
    Expense_Type_Concatenation: 'Travel Ticket,Local Conveyance,Food',
    Expense_Date: '2026-09-30',
    Total_Raised_Amount: 3911,
    Claimed_Amount: 2391,
  }, 'PkEKJ_HoBNIi');
  assert.equal(expense.expense_type, 'Travel Ticket,Local Conveyance,Food');
  assert.match(String(expense.expense_date), /^2026-09-30/);
  assert.equal(expense.raised_amount, 3911);
  assert.equal(expense.claimed_amount, 2391);
});

test('round trip and multi city read Boarding / Destination_1 place fields', () => {
  const roundTrip = travelPlaceFieldsFromRaw({
    OnewayRound_tripNot_applicable: 'Round Trip',
    Boarding: 'Chennai, Tamil Nadu, India',
    Destination_1: 'Karur, Tamil Nadu, India',
    Boarding_From_1: '{"description":"Chennai, Tamil Nadu, India","place_id":"abc"}',
    Destination_To_3: { description: 'Karur, Tamil Nadu, India', place_id: 'xyz' },
    Show_Source: 'Chennai, Tamil Nadu, India',
    Show_Destination: 'Karur, Tamil Nadu, India',
    Travel_Type: 'oneWay',
  });
  assert.equal(roundTrip.from_city, 'Chennai');
  assert.equal(roundTrip.to_city, 'Karur');
  assert.equal(roundTrip.trip_type, 'Round Trip');

  const flightRound = travelPlaceFieldsFromRaw({
    OnewayRound_tripNot_applicable: 'One Way',
    Travel_Type: 'roundTrip',
    FS_From_City: 'Chennai',
    FS_To_City: 'Kolkata',
    Show_Source: 'Round Trip',
    Show_Destination: 'Round Trip',
  });
  assert.equal(flightRound.from_city, 'Chennai');
  assert.equal(flightRound.to_city, 'Kolkata');

  const multiCity = travelPlaceFieldsFromRaw({
    OnewayRound_tripNot_applicable: 'Multi City',
    Boarding_From_1: { description: 'Ahmedabad' },
    Destination_To_3: { description: 'Surat' },
  });
  assert.equal(multiCity.from_city, 'Ahmedabad');
  assert.equal(multiCity.to_city, 'Surat');
  assert.equal(multiCity.trip_type, 'Multi City');
});

test('overlayTravelPlacesFromItems fills place fields from Kissflow items', () => {
  const appId = 'Expense_and_Travel_Management_A00';
  const out = overlayTravelPlacesFromItems(
    [{ id: 'abc', request_id: 'TRReq-1' }],
    [{
      _id: 'abc',
      FS_From_City: 'Chennai',
      FS_To_City: 'Coimbatore',
      FS_Departure_Date: '2026-10-23',
      FS_Trip_Type: 'oneWay',
    }],
    appId,
  );
  assert.equal(out[0].from_city, 'Chennai');
  assert.equal(out[0].to_city, 'Coimbatore');
  assert.equal(out[0].trip_type, 'oneWay');
  assert.match(String(out[0].departure_date), /^2026-10-23/);

  const filled = overlayTravelPlacesFromItems(
    [{ id: 'PkEI5eXjAcO6', request_id: 'TRReq-Refex-FY26-017', from_city: '—', to_city: '' }],
    [{
      _id: 'PkEI5eXjAcO6',
      OnewayRound_tripNot_applicable: 'Round Trip',
      Boarding: 'Chennai, Tamil Nadu, India',
      Destination_1: 'Karur, Tamil Nadu, India',
    }],
    appId,
  );
  assert.equal(filled[0].from_city, 'Chennai');
  assert.equal(filled[0].to_city, 'Karur');
});

test('travel expense raised amount ignores Total Raise after the mapping undo', () => {
  const appId = 'Expense_and_Travel_Management_A00';
  const cleared = overlayTravelPlacesFromItems(
    [{ id: 'PkEkc5FChkBC', process_id: 'Travel expense', raised_amount: 10825.81 }],
    [{ _id: 'PkEkc5FChkBC', Total_Raise: 10825.81, Total_Raised_Amount: 0 }],
    appId,
  );
  assert.equal(cleared[0].raised_amount, undefined);

  const kept = overlayTravelPlacesFromItems(
    [{ id: 'exp1', process_id: 'Travel expense', raised_amount: 10825.81 }],
    [{ _id: 'exp1', Total_Raised_Amount: 3911 }],
    appId,
  );
  assert.equal(kept[0].raised_amount, 3911);
});

test('ems details skip empty and concatenate expense types', () => {
  const details = emsDetailFieldsFromRaw({
    Expense_Date: '2026-10-05',
    Designation: 'Assistant Vice President',
    Department: 'Operations',
    Expense_By: 'Employee',
    Restaurant_Name: "McDonald's",
    From_1: 'Delhi Airport',
    To_1: 'Hotel Udmaan',
    Have_Advance: false,
    L1_Manager_Status: 'Approved',
  });
  assert.equal(details.designation, 'Assistant Vice President');
  assert.equal(details.from_city, 'Delhi Airport');
  assert.equal(details.have_advance, 'No');
  assert.match(String(details.expense_date), /^2026-10-05/);

  const rows = buildLiveRecordRows([{
    _id: 'ems1',
    _process_id: 'Travel_Expense_A00',
    Expense_ID: 'Exp--FY26-006',
    Expense_Type: ['Food Claim', 'Local Conveyance'],
    Expense_Date: '2026-10-05',
    Designation: 'AVP',
    Total_Amount: 17060,
    _status: 'InProgress',
    _created_at: '2026-10-05T07:27:53Z',
  }], 'EMS_001_A00');
  assert.equal(rows[0].expense_type, 'Food Claim, Local Conveyance');
  assert.equal(rows[0].designation, 'AVP');
  const api = serializeRecordItem(rows[0]);
  assert.equal(api.expense_type, 'Food Claim, Local Conveyance');
  assert.equal(api.designation, 'AVP');
  assert.match(String(api.expense_date), /^2026-10-05/);
});

test('overlay fills EMS extras from Kissflow items', () => {
  const out = overlayTravelPlacesFromItems(
    [{ id: 'ems1', request_id: 'Exp--FY26-006', expense_type: '—' }],
    [{
      _id: 'ems1',
      Expense_Type_1: 'Local Conveyance',
      Expense_Date: '2026-10-05',
      Department: 'Operations',
    }],
    'EMS_001_A00',
  );
  assert.equal(out[0].expense_type, 'Local Conveyance');
  assert.equal(out[0].department, 'Operations');
  assert.match(String(out[0].expense_date), /^2026-10-05/);
});

test('expense entity is the stored entity code, not the company or Refex bucket', () => {
  const rows = buildLiveRecordRows([{
    _id: 'ems-entity',
    Entity: { Name: 'Refex Industries Limited', Code: 'RIL_RMC' },
    Company: { Name: 'Refex Industries Limited' },
  }], 'EMS_001_A00');
  assert.equal(rows[0].entity, 'RIL_RMC');
  assert.equal(rows[0].entity_key, 'ril_rmc');
});

test('expense company is the stored company name, not the entity code', () => {
  const rows = buildLiveRecordRows([{
    _id: 'ems-company',
    Entity: { Name: 'Refex Industries Limited', Code: 'RIL_RMC' },
    Company: { Name: 'Sherisha Technologies Private Limited' },
  }], 'EMS_001_A00');
  assert.equal(rows[0].company, 'Sherisha Technologies Private Limited');
  assert.equal(rows[0].entity, 'RIL_RMC');
});

test('expense overlay replaces a catalog company with the database company name', () => {
  const out = overlayTravelPlacesFromItems(
    [{ id: 'ems1', company: 'Refex Industries Limited', company_name: 'Refex Industries Limited' }],
    [{ _id: 'ems1', Company: { Name: 'Sherisha Technologies Private Limited' } }],
    'EMS_001_A00',
  );
  assert.equal(out[0].company, 'Sherisha Technologies Private Limited');
  assert.equal(out[0].company_name, 'Sherisha Technologies Private Limited');
});

test('expense company is Company SCIM on the claim, not the entity', () => {
  const rows = buildLiveRecordRows([{
    _id: 'ems-scim',
    Entity: 'ADMS_MedTech',
    Company__SCIM: 'Refex Holding Private Limited',
  }], 'EMS_001_A00');
  assert.equal(rows[0].company, 'Refex Holding Private Limited');
  assert.equal(rows[0].company_name, 'Refex Holding Private Limited');
  assert.equal(rows[0].entity, 'ADMS_MedTech');
});

test('expense company reads a nested Kissflow company lookup, not the entity', () => {
  const rows = buildLiveRecordRows([{
    _id: 'ems-lookup',
    Entity: { Code: 'RIL_RMC', Name: 'Refex' },
    Company: { v: { Name: 'Refex Green Mobility Limited' } },
  }], 'EMS_001_A00');
  assert.equal(rows[0].company, 'Refex Green Mobility Limited');
  assert.equal(rows[0].entity, 'RIL_RMC');
});
