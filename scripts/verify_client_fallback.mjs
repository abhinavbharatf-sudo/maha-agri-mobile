import { listStaffDirectory, createOrInviteStaff, updateStaffProfile, toggleStaffStatus, authorizeInterviewer, toggleInterviewerStatus, getInterviewerAuditHistory } from '../src/careers/lib/api.js';

console.log('Testing listStaffDirectory with local env client...');
const res = await listStaffDirectory();
console.log('Error:', res.error);
console.log('Data length:', res.data.length);
console.log('Sample data:', res.data.slice(0, 2));

console.log('\nTesting search filter:');
const searchRes = await listStaffDirectory({ search: 'Aarav' });
console.log('Search Aarav count:', searchRes.data.length);

console.log('\nTesting designation filter:');
const desigRes = await listStaffDirectory({ designation: 'CSM' });
console.log('Designation CSM count:', desigRes.data.length);

console.log('\nTesting department filter:');
const deptRes = await listStaffDirectory({ department: 'Customer Support' });
console.log('Department Customer Support count:', deptRes.data.length);

console.log('\nTesting status filter:');
const activeRes = await listStaffDirectory({ status: 'active' });
const inactiveRes = await listStaffDirectory({ status: 'inactive' });
console.log('Active count:', activeRes.data.length, 'Inactive count:', inactiveRes.data.length);
