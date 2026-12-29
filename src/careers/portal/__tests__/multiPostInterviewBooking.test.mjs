import test from 'node:test';
import assert from 'node:assert/strict';

test('MAHA-AGRI RMS — Multi-Post Pooled Online Interview Slots & 20+10 Cadence Suite', async (t) => {
  await t.test('1. Pooled Slot Structure & Job Nullability (All Live Roles)', () => {
    // A pooled slot is created with job_posting_id = null to serve all live job roles
    const pooledSlot = {
      id: 'slot-pooled-001',
      job_posting_id: null,
      slot_date: '2026-11-25',
      slot_time: '10:00',
      duration_minutes: 20,
      buffer_minutes: 10,
      capacity: 1,
      booked_count: 0,
      status: 'open',
      mode: 'online',
    };

    assert.equal(pooledSlot.job_posting_id, null, 'Pooled slot must have job_posting_id = null');
    assert.equal(pooledSlot.duration_minutes, 20, 'Slot duration must be strictly 20 minutes');
    assert.equal(pooledSlot.buffer_minutes, 10, 'Gap buffer must be strictly 10 minutes');
    assert.equal(pooledSlot.capacity, 1, 'Capacity must be strictly 1 candidate per slot');
  });

  await t.test('2. Exact 20 Min + 10 Min Cadence Calculation (30-Minute Interval)', () => {
    // Generate consecutive slots between 10:00 and 12:00
    const startHour = 10;
    const startMin = 0;
    const endHour = 12;
    const endMin = 0;
    const duration = 20;
    const buffer = 10;
    const step = duration + buffer; // 30 minutes

    const slots = [];
    let currentTotalMinutes = startHour * 60 + startMin;
    const endTotalMinutes = endHour * 60 + endMin;

    while (currentTotalMinutes + duration <= endTotalMinutes) {
      const h = Math.floor(currentTotalMinutes / 60);
      const m = currentTotalMinutes % 60;
      const startTimeStr = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      const endM = (currentTotalMinutes + duration) % 60;
      const endH = Math.floor((currentTotalMinutes + duration) / 60);
      const endTimeStr = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}`;

      slots.push({
        start: startTimeStr,
        end: endTimeStr,
        duration,
        buffer,
      });

      currentTotalMinutes += step;
    }

    assert.equal(slots.length, 4, 'Between 10:00 and 12:00, exactly 4 slots of 20m + 10m buffer should be generated');
    assert.deepEqual(slots[0], { start: '10:00', end: '10:20', duration: 20, buffer: 10 });
    assert.deepEqual(slots[1], { start: '10:30', end: '10:50', duration: 20, buffer: 10 });
    assert.deepEqual(slots[2], { start: '11:00', end: '11:20', duration: 20, buffer: 10 });
    assert.deepEqual(slots[3], { start: '11:30', end: '11:50', duration: 20, buffer: 10 });
  });

  await t.test('3. Candidate Slot Visibility: Pooled Slots Available to All Active Live Roles', () => {
    const slots = [
      { id: 's1', job_posting_id: null, slot_time: '10:00', status: 'open' },
      { id: 's2', job_posting_id: 'job-agri-officer', slot_time: '10:30', status: 'open' },
      { id: 's3', job_posting_id: 'job-clerk', slot_time: '11:00', status: 'open' },
      { id: 's4', job_posting_id: null, slot_time: '11:30', status: 'open' },
    ];

    // Candidate applying for Agri Officer should see both Agri Officer specific slots AND pooled slots
    const candidateJobId = 'job-agri-officer';
    const visibleSlotsForCandidate = slots.filter(
      s => s.job_posting_id === null || s.job_posting_id === candidateJobId
    );

    assert.equal(visibleSlotsForCandidate.length, 3, 'Agri Officer candidate should see 2 pooled slots + 1 specific slot');
    assert.deepEqual(visibleSlotsForCandidate.map(s => s.id), ['s1', 's2', 's4']);

    // Candidate applying for Accounts Officer (no specific slots) should still see pooled slots
    const accountsJobId = 'job-accounts';
    const visibleSlotsForAccounts = slots.filter(
      s => s.job_posting_id === null || s.job_posting_id === accountsJobId
    );

    assert.equal(visibleSlotsForAccounts.length, 2, 'Accounts candidate sees both pooled slots');
    assert.deepEqual(visibleSlotsForAccounts.map(s => s.id), ['s1', 's4']);
  });

  await t.test('4. Position-wise 6-State Interview Lifecycle Controller Logic', () => {
    const jobPostings = [
      { id: 'job-1', title: 'Taluka Krishi Adhikari', vacancy_allocations: { interview_status: 'active' } },
      { id: 'job-2', title: 'Assistant Agriculture Officer', vacancy_allocations: { interview_status: 'on_hold', interview_status_reason: 'Administrative scrutiny' } },
      { id: 'job-3', title: 'Data Entry Operator', vacancy_allocations: { interview_status: 'paused', interview_status_reason: 'Phase 1 verification' } },
      { id: 'job-4', title: 'Accounts Officer', vacancy_allocations: { interview_status: 'booking_closed', interview_status_reason: 'Quota fulfilled' } },
      { id: 'job-5', title: 'Senior Agronomist', vacancy_allocations: { interview_status: 'completed' } },
      { id: 'job-6', title: 'Field Assistant', vacancy_allocations: { interview_status: 'cancelled' } },
      { id: 'job-7', title: 'Clerk', vacancy_allocations: {} }, // defaults to active
    ];

    // Helper checking if new booking is permitted for a role
    function isBookingAllowed(job) {
      const status = job.vacancy_allocations?.interview_status || 'active';
      return status === 'active';
    }

    assert.equal(isBookingAllowed(jobPostings[0]), true, 'Job 1 is active (booking open)');
    assert.equal(isBookingAllowed(jobPostings[1]), false, 'Job 2 is on_hold (booking halted)');
    assert.equal(isBookingAllowed(jobPostings[2]), false, 'Job 3 is paused (booking halted)');
    assert.equal(isBookingAllowed(jobPostings[3]), false, 'Job 4 is booking_closed (booking halted)');
    assert.equal(isBookingAllowed(jobPostings[4]), false, 'Job 5 is completed');
    assert.equal(isBookingAllowed(jobPostings[5]), false, 'Job 6 is cancelled');
    assert.equal(isBookingAllowed(jobPostings[6]), true, 'Job 7 defaults to active');

    // Verification of prior booking security:
    // Hold, Paused, or Booking Closed NEVER invalidates existing confirmed bookings
    const candidateBookings = [
      { id: 'bk-1', job_posting_id: 'job-2', status: 'confirmed', candidate_name: 'Sunil Jadhav' },
      { id: 'bk-2', job_posting_id: 'job-4', status: 'confirmed', candidate_name: 'Pooja Shinde' },
    ];

    function filterValidBookingsForInterview(bookings, jobPosting) {
      // Regardless of job status (on_hold or booking_closed), existing bookings remain valid
      return bookings.filter(b => b.job_posting_id === jobPosting.id && b.status === 'confirmed');
    }

    const validBookingsJob2 = filterValidBookingsForInterview(candidateBookings, jobPostings[1]);
    assert.equal(validBookingsJob2.length, 1, 'Existing booking for On Hold job remains valid and intact');
    assert.equal(validBookingsJob2[0].candidate_name, 'Sunil Jadhav');

    const validBookingsJob4 = filterValidBookingsForInterview(candidateBookings, jobPostings[3]);
    assert.equal(validBookingsJob4.length, 1, 'Existing booking for Booking Closed job proceeds as scheduled');

    // Candidate portal status notice generator
    function getCandidatePortalNotice(job) {
      const status = job.vacancy_allocations?.interview_status || 'active';
      if (status === 'active') return null;

      const titles = {
        on_hold: 'Interview Booking On Hold',
        paused: 'Interview Process Paused',
        booking_closed: 'Interview Slot Booking Closed',
        completed: 'Interview Evaluation Phase Concluded',
        cancelled: 'Interview Schedule Cancelled',
      };
      return {
        canBook: false,
        status,
        title: titles[status],
        reason: job.vacancy_allocations?.interview_status_reason || null,
      };
    }

    const holdNotice = getCandidatePortalNotice(jobPostings[1]);
    assert.equal(holdNotice.title, 'Interview Booking On Hold');
    assert.equal(holdNotice.reason, 'Administrative scrutiny');

    const closedNotice = getCandidatePortalNotice(jobPostings[3]);
    assert.equal(closedNotice.title, 'Interview Slot Booking Closed');

    // Reopen / Resume transition with audit history entry
    function resumeJobInterview(job, reason, changedBy) {
      const currentAlloc = job.vacancy_allocations || {};
      const oldStatus = currentAlloc.interview_status || 'active';
      const history = [...(currentAlloc.interview_history || [])];
      history.push({
        timestamp: '2026-11-20T19:30:00.000Z',
        old_status: oldStatus,
        new_status: 'active',
        changed_by: changedBy,
        reason,
      });

      return {
        ...job,
        vacancy_allocations: {
          ...currentAlloc,
          interview_status: 'active',
          interview_status_reason: reason,
          interview_history: history,
        },
      };
    }

    const resumedJob = resumeJobInterview(jobPostings[1], 'Administrative scrutiny complete, resuming booking', 'HR Admin');
    assert.equal(isBookingAllowed(resumedJob), true, 'Resumed job allows new candidate bookings');
    assert.equal(resumedJob.vacancy_allocations.interview_history.length, 1);
    assert.equal(resumedJob.vacancy_allocations.interview_history[0].old_status, 'on_hold');
    assert.equal(resumedJob.vacancy_allocations.interview_history[0].new_status, 'active');
  });

  await t.test('5. Single Slot Mutual Exclusivity: Capacity=1 Locks for Any Job Once Booked', () => {
    let slot = {
      id: 'slot-pooled-99',
      job_posting_id: null, // open to all
      capacity: 1,
      booked_count: 0,
      status: 'open',
    };

    // Candidate A from Agri Officer books the slot
    function bookSlot(targetSlot, application) {
      if (targetSlot.booked_count >= targetSlot.capacity || targetSlot.status !== 'open') {
        throw new Error('SLOT_FULL: This slot is already booked and unavailable.');
      }
      return {
        ...targetSlot,
        booked_count: targetSlot.booked_count + 1,
        status: (targetSlot.booked_count + 1 >= targetSlot.capacity) ? 'full' : 'open',
        booked_by_application: application.id,
        applied_job_title: application.job_title,
      };
    }

    // Booking 1 succeeds
    const appA = { id: 'app-agri-001', job_title: 'Krishi Adhikari' };
    slot = bookSlot(slot, appA);
    assert.equal(slot.booked_count, 1);
    assert.equal(slot.status, 'full');
    assert.equal(slot.applied_job_title, 'Krishi Adhikari');

    // Candidate B from Clerk attempts to book the SAME slot -> Rejection guaranteed
    const appB = { id: 'app-clerk-002', job_title: 'Senior Clerk' };
    assert.throws(
      () => bookSlot(slot, appB),
      /SLOT_FULL/,
      'Cannot double-book a slot even if candidate is from another job position'
    );
  });

  await t.test('6. Interviewer Visibility & 100-Mark Rubric Integrity', () => {
    // Interviewer sees the candidate and their specific applied job title even on pooled slots
    const bookingInCockpit = {
      id: 'bk-1',
      slot_id: 'slot-pooled-99',
      application: {
        id: 'app-agri-001',
        application_number: 'MAHA-2026-0099',
        job_posting: {
          title: 'Krishi Adhikari (Group B)',
        },
        candidate: {
          full_name: 'Suresh Patil',
          mobile: '9876543210',
        },
      },
    };

    const displayedTitle = bookingInCockpit.application?.job_posting?.title || 'General Recruitment';
    assert.equal(displayedTitle, 'Krishi Adhikari (Group B)');

    // Rubric retains exactly 100 marks total across all 5 dimensions
    const rubricMaxMarks = {
      communication: 20,
      subject_knowledge: 25,
      experience: 15,
      practical_knowledge: 25,
      overall_rating: 15,
    };
    const totalMax = Object.values(rubricMaxMarks).reduce((a, b) => a + b, 0);
    assert.equal(totalMax, 100, 'Interview evaluation rubric must total exactly 100 marks');
  });

  await t.test('7. Canonical Lifecycle Rules Preservation: Attendance vs Completion', () => {
    // Rule: attendance_status === 'present' with session.status === null is NOT completed
    function deriveInterviewState(attendanceStatus, sessionStatus, applicationStatus) {
      if (sessionStatus === 'completed' || applicationStatus === 'interview_completed') {
        return 'COMPLETED';
      }
      if (attendanceStatus === 'present' && !sessionStatus) {
        return 'PRESENT_AWAITING_INTERVIEW';
      }
      if (attendanceStatus === 'absent') {
        return 'ABSENT_NO_SHOW';
      }
      return 'SCHEDULED';
    }

    assert.equal(
      deriveInterviewState('present', null, 'shortlisted_for_interview'),
      'PRESENT_AWAITING_INTERVIEW',
      'Present candidate without completed session must NOT be marked completed'
    );
    assert.equal(
      deriveInterviewState('present', 'completed', 'shortlisted_for_interview'),
      'COMPLETED',
      'Completed session marks interview as completed'
    );
    assert.equal(
      deriveInterviewState('absent', null, 'shortlisted_for_interview'),
      'ABSENT_NO_SHOW',
      'Absent candidate is marked no-show'
    );
  });
});
