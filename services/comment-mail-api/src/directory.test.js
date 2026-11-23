'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_DIRECTORY, applyRouting, resolveCommentRecipients } = require('./directory');

const SAP_CC = [
  'sarwar.syed@nttdata.com',
  'chandana.metikala@nttdata.com',
  'kishore.yepuri@extrovis.com',
  'vishnu.vishwanadh@refexls.com',
  'naveen.gudla@refexls.com',
];

function lower(list) {
  return list.map((item) => item.toLowerCase());
}

describe('comment mail directory', () => {
  it('uses nttdata.com for SAP modules; Prasad MM keeps bs.nttdata.com', () => {
    const pp = resolveCommentRecipients(DEFAULT_DIRECTORY, {
      entity: 'Extrovis',
      role: 'employee',
      sap: true,
      sapModule: 'PP/QM',
      assignedTo: 'Waiting for Pickup',
    });
    assert.deepEqual(lower(pp.to), ['sumeet.dongre@nttdata.com']);
    assert.equal(JSON.stringify(pp).includes('bs.nttdata.com'), false);
    const mm = resolveCommentRecipients(DEFAULT_DIRECTORY, {
      entity: 'Pharma Pack',
      role: 'employee',
      sap: true,
      sapModule: 'MM',
    });
    assert.deepEqual(lower(mm.to), [
      'chinmayee.maharana@nttdata.com',
      'prasad.mandula@bs.nttdata.com',
    ]);
    const sd = resolveCommentRecipients(DEFAULT_DIRECTORY, {
      entity: 'Extrovis',
      role: 'employee',
      sap: true,
      sapModule: 'SD',
      assignedTo: 'Tanuja Villa',
    });
    assert.deepEqual(lower(sd.to), ['tanuja.villa@nttdata.com', 'anusha.shyamala@nttdata.com']);
  });

  it('copies the same SAP Cc list for every entity', () => {
    const kavis = resolveCommentRecipients(DEFAULT_DIRECTORY, {
      entity: 'Kavis',
      role: 'agent',
      sap: true,
      requesterEmail: 'employee@kavispharma.com',
    });
    assert.deepEqual(lower(kavis.cc), SAP_CC);
    assert.equal(kavis.cc.includes('Vidhya.Kumar@kavispharma.com'), false);
    const modepro = resolveCommentRecipients(DEFAULT_DIRECTORY, {
      entity: 'ModePro',
      role: 'employee',
      sap: true,
      assignedTo: 'Pradip Kakade',
    });
    assert.deepEqual(lower(modepro.to), ['pradip.kakade@modepro.com']);
    assert.deepEqual(lower(modepro.cc), SAP_CC);
  });

  it('keeps non-SAP entity mail on the entity list', () => {
    const pharma = resolveCommentRecipients(DEFAULT_DIRECTORY, {
      entity: 'Pharma Pack',
      role: 'employee',
      sap: false,
    });
    assert.deepEqual(lower(pharma.to), ['agnes.simon@pharmapack.hu', 'gabriella.farkas@pharmapack.hu']);
    assert.deepEqual(lower(pharma.cc), ['agnes.simon@pharmapack.hu', 'gabriella.farkas@pharmapack.hu']);
    assert.equal(pharma.from, 'itsupport@extrovis.com');
  });

  it('keeps the entity Cc when the mail service applies routing', async () => {
    const routed = await applyRouting(
      { routing: { entity: 'Pharma Pack', role: 'employee', sap: false } },
      { to: ['old@example.com'], cc: [] },
    );
    assert.deepEqual(routed.to, ['agnes.simon@pharmapack.hu', 'gabriella.farkas@pharmapack.hu']);
    assert.deepEqual(routed.cc, ['agnes.simon@pharmapack.hu', 'gabriella.farkas@pharmapack.hu']);
  });
});
