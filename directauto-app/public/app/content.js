/* Guide content shared by the website (window.DA_CONTENT) and the server (require), so the page visitors see and
 * the text search engines and AI assistants read always match. Admins can replace the steps and the glossary in
 * Admin > Website; the FAQ is edited here.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.DA_CONTENT = factory();
})(typeof self !== "undefined" ? self : this, function () {
  return {
      GLOSSARY: [
      { term: "Highest bidder wins", cat: "Auction", def: "Japanese car auctions work like any other auction: the highest bidder wins the lot." },
      { term: "Proxy bidding", cat: "Auction", def: "Bids are placed by proxy, so even with a high maximum you only pay just over the next-highest bidder.", example: "Your maximum is ¥500,000 and the next-highest bid is ¥400,000, you win at ¥401,000, not ¥500,000." },
      { term: "Auction sheet", cat: "Auction", def: "The inspection report written at the auction house (USS, TAA, JU…). It records grade, first registration, mileage, chassis number and every scratch, dent and repair. We share the original with an English translation before every bid." },
      { term: "Auction grade", cat: "Auction", def: "The overall score on the auction sheet, from S (as new) through 6, 5, 4.5, 4, 3.5 down to R/RA (repaired). Interior is graded separately A-E." },
      { term: "Bid price", cat: "Auction", def: "The highest price a bidder is willing to pay for a lot." },
      { term: "FOB (Free on Board)", cat: "Pricing", def: "The vehicle price plus transport, insurance and loading costs up to the port of departure in Japan." },
      { term: "C&F (Cost and Freight)", cat: "Pricing", def: "The vehicle price including all costs and freight to the destination port (Colombo)." },
      { term: "CIF (Cost, Insurance and Freight)", cat: "Pricing", def: "Vehicle price, insurance during delivery and shipping freight. Risk passes to the buyer after delivery at the destination port." },
      { term: "LC (Letter of Credit)", cat: "Payment & docs", def: "A bank guarantee used to pay for the vehicle. The LC is opened within 7 days of the pro-forma invoice; we help prepare the bank documents." },
      { term: "Pro-forma invoice", cat: "Payment & docs", def: "The preliminary invoice issued after a successful bid. Your bank needs it to open the LC." },
      { term: "B/L (Bill of Lading)", cat: "Payment & docs", def: "The official shipping document signed by the carrier, listing the cargo in transit from Japan to Sri Lanka." },
      { term: "Arrival date", cat: "Shipping", def: "The date the vessel is due at the port of delivery, usually about 20 days after loading." },
      { term: "Clearance agent", cat: "Shipping", def: "A nominated third party who clears the vehicle through Sri Lanka Customs. Duty and levies are paid directly to Customs." }
    ],
      STEPS: [
      { t: "Select your vehicle", d: "Day 1-3", icon: "search", body: "We learn what you need, then review thousands of lots from reputed auction houses to shortlist the right car at the right price." },
      { t: "Bid at auction", d: "Weekly", icon: "gavel", body: "After a 100% refundable deposit we send the original auction sheet with an English translation, photos and a bid amount for your approval. If the car sells below your bid, you keep the difference." },
      { t: "Pay by LC", d: "Within 7 days", icon: "doc", body: "Open a Letter of Credit within 7 days of the pro-forma invoice. We prepare the bank documents with you." },
      { t: "Shipping", d: "~20 days at sea", icon: "ship", body: "Export certificate and inspections done, the vehicle is loaded. Duty and levies go directly to Sri Lanka Customs via a nominated clearance agent." },
      { t: "Delivery", d: "30-45 days total", icon: "car", body: "Cleared, registered and handed over. Track every stage in My account." }
    ],
    // Questions people ask before importing a car. Short, factual answers (Google and AI assistants quote these).
    FAQ: [
      { q: "How do I import a car from Japan to Sri Lanka?", a: "Tell us the car, year and budget. We shortlist matching lots at the weekly Japanese auctions (USS, TAA, JU and others), send you the auction sheet with an English translation, and bid only after you approve. After a win you open a Letter of Credit (LC) with your bank, the car is shipped to Colombo, cleared through Sri Lanka Customs by a clearance agent, registered and handed over to you." },
      { q: "How long does it take to import a car from Japan?", a: "About 30 to 45 days in total: choosing and bidding usually takes a few days to a week, the LC is opened within 7 days of the pro-forma invoice, and the ship takes about 20 days from Japan to Colombo, followed by customs clearance and registration." },
      { q: "How much import duty do I pay for a car in Sri Lanka?", a: "Import taxes are Customs Import Duty, a surcharge on that duty, excise duty (based on engine cc or motor kW, fuel type and age), luxury tax above a CIF threshold, VAT and SSCL. The total depends on the car, so use our free vehicle import duty calculator for an estimate, and ask us to confirm before you open an LC. Rates change through government gazettes." },
      { q: "Is the deposit refundable?", a: "Yes. The deposit is 100% refundable if we do not win a car for you. It protects you and us from last-minute cancellations and spam bids." },
      { q: "What is a Japanese auction sheet?", a: "The inspection report written by the auction house. It records the overall grade, interior grade, mileage, first registration, chassis number and every scratch, dent or repair marked on a car diagram. We translate it into English before every bid." },
      { q: "Which auction grade is good?", a: "Grades run from S (as new) through 6, 5, 4.5, 4, 3.5 and lower, with R or RA for repaired cars. Grade 4 and above is a good, clean car for most buyers; 4.5 and 5 are excellent. Always read the damage codes on the sheet as well as the grade." },
      { q: "What is the difference between FOB and CIF?", a: "FOB (Free on Board) is the car price up to loading at the port in Japan. CIF (Cost, Insurance and Freight) adds sea freight and insurance to Colombo. Sri Lanka Customs calculates duty on the CIF value." },
      { q: "How do I pay for an imported car?", a: "Through a Letter of Credit (LC) from your bank, opened within 7 days of the pro-forma invoice. We help you prepare the bank documents. Duties and levies are paid directly to Sri Lanka Customs through the clearance agent." },
      { q: "Can I see the car before you bid?", a: "Yes. Before every bid we send the original auction sheet with an English translation, the auction photos and our suggested bid amount. We only bid with your approval." },
      { q: "Do you import cars from Australia and the UK?", a: "Yes. Most cars come from Japanese auctions, and we also source vehicles from Australia, the UK and other markets." },
      { q: "Do you have cars already in Sri Lanka?", a: "Yes. Our Ex Stock page lists imported cars that are already in Sri Lanka, with prices and the auction sheet for each car." },
      { q: "Can I track my car after I order?", a: "Yes. Every order moves through the stages Requested, Bidding, Won, LC opened, Shipped, Arrived and Delivered, and you can follow each stage in My account. We also email you when the stage changes." }
    ]
  };
});
