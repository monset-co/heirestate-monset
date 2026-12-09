// What a Library file can be tagged as: the papers a Philippine property sale, lease or listing goes
// through, grouped as the team thinks of them. Used by the Library, each property's files and Mons
// (admin/worker/mons.js), so all three agree. A tag can be added here freely: the table only caps
// how many a file has.
export const TAG_GROUPS = [
  ["Contracts", ["Contract to Sell", "Deed of Absolute Sale", "Deed of Conditional Sale", "Deed of Assignment", "Lease Contract", "Reservation Agreement", "Memorandum of Agreement", "Special Power of Attorney"]],
  ["Brokerage", ["Authority to Sell", "Exclusive Authority to Sell", "Authority to Lease", "Brokerage Agreement", "Co-brokerage Agreement", "Commission Agreement"]],
  ["Proposals and offers", ["Proposal", "Letter of Intent", "Offer to Purchase", "Sample Computation", "Price List", "Payment Scheme"]],
  ["Title and taxes", ["Title (TCT/CCT)", "Tax Declaration", "Real Property Tax Receipt", "Certificate Authorizing Registration", "Capital Gains Tax and DST"]],
  ["The property", ["Floor Plan", "Brochure", "Appraisal", "Inspection or Turnover Checklist", "Dues Clearance", "Building Permit or Occupancy"]],
  ["Client and payments", ["Valid ID", "Proof of Income", "Official or Acknowledgement Receipt", "Statement of Account", "Bank or Pag-IBIG Loan Papers"]],
  ["Other", ["Form", "Report", "Correspondence"]],
];
export const TAGS = TAG_GROUPS.flatMap(([, t]) => t);
