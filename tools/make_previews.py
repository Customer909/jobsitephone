"""Builds JobsitePhone preview websites for prospects.
Each page is clearly labeled a preview made by JobsitePhone (not the business's
official site), is noindex, and uses only public facts: name, trade, city,
public phone, Yelp rating/count (linked to the Yelp page, no copied reviews).
Run: python3 tools/make_previews.py
"""
from urllib.parse import quote
import html, os, re, json

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEMO_TEL = '(562) 647-3168'

TRADES = {
    'tree': dict(
        headline='Tree trimming and removal in {city}',
        services=[('Tree trimming & pruning', 'Healthy, safe cuts that keep trees looking good and away from the house.'),
                  ('Tree removal', 'Dead, leaning or unwanted trees taken down safely, start to finish.'),
                  ('Stump grinding', 'Stumps ground down so the yard is usable again.'),
                  ('Palm tree trimming', 'Fronds and seed pods cleaned up on palms of any height.'),
                  ('Storm & emergency work', 'Fallen trees and broken limbs handled fast.'),
                  ('Clean-up & haul-away', 'Branches, wood and debris hauled away when the job is done.')],
        icon='<path d="M12 22V12m0 0c-4 0-7-3-7-7 4 0 7 3 7 7zm0 0c4 0 7-3 7-7-4 0-7 3-7 7z"/>'),
    'concrete': dict(
        headline='Concrete work in {city} and nearby',
        services=[('Driveways', 'New driveways and driveway replacement, poured and finished right.'),
                  ('Patios', 'Backyard patios and slabs for outdoor living.'),
                  ('Sidewalks & walkways', 'Walkways, steps and paths that last.'),
                  ('Stamped & decorative', 'Stamped, colored and textured finishes.'),
                  ('Removal & replacement', 'Cracked or broken concrete removed and replaced.'),
                  ('Block walls & masonry', 'Block walls, borders and masonry repairs.')],
        icon='<rect x="3" y="11" width="18" height="10" rx="1"/><path d="M3 15h18M9 11v4m6 0v6"/>'),
    'fence': dict(
        headline='Wrought iron gates and fences in {city}',
        services=[('Wrought iron gates', 'Driveway and walk gates built to fit your home.'),
                  ('Fences & railings', 'Iron fences, stair railings and balcony rails.'),
                  ('Security doors & window guards', 'Strong, good-looking protection for doors and windows.'),
                  ('Welding & repairs', 'Broken hinges, bent bars and rusted sections fixed.'),
                  ('Gate motors', 'Automatic gate openers installed and repaired.'),
                  ('Sandblast & paint', 'Old ironwork cleaned up and repainted.')],
        icon='<path d="M4 21V7l2-3 2 3v14M10 21V7l2-3 2 3v14M16 21V7l2-3 2 3v14M3 11h18M3 17h18"/>'),
    'pool': dict(
        headline='Pool cleaning and repair in {city}',
        services=[('Weekly pool service', 'Skim, brush, vacuum and balance the water every week.'),
                  ('Green pool clean-up', 'Cloudy or green pools brought back to clear.'),
                  ('Equipment repair', 'Pumps, filters, heaters and timers fixed or replaced.'),
                  ('Filter cleaning', 'Cartridge and DE filters cleaned so the water stays clear.'),
                  ('Spa service', 'Spas and hot tubs cleaned and balanced.'),
                  ('Openings & one-time cleans', 'Getting a pool ready for a party, a sale or summer.')],
        icon='<path d="M2 18c2 0 2-1.5 4-1.5S8 18 10 18s2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5M2 14c2 0 2-1.5 4-1.5S8 14 10 14s2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5M8 12V5a2 2 0 0 1 4 0M16 12V5a2 2 0 0 0-4 0"/>'),
    'cleaning': dict(
        headline='House cleaning in {city} and nearby',
        services=[('Regular house cleaning', 'Weekly or every-other-week cleaning you can count on.'),
                  ('Deep cleaning', 'Top-to-bottom cleaning for kitchens, baths and every room.'),
                  ('Move-in / move-out', 'Homes and apartments left spotless for the next owner.'),
                  ('Kitchens & bathrooms', 'Counters, appliances, tile and fixtures cleaned and shined.'),
                  ('Office cleaning', 'Small offices kept clean on your schedule.'),
                  ('One-time cleans', 'Before a party, after guests, or just because.')],
        icon='<path d="M12 3l1.8 3.7L18 8l-4.2 1.3L12 13l-1.8-3.7L6 8l4.2-1.3zM5 15l.9 1.9L8 18l-2.1.6L5 21l-.9-2.4L2 18l2.1-1.1zM19 13l.9 1.9 2.1.6-2.1.9L19 19l-.9-2.6-2.1-.9 2.1-.6z"/>'),
    'painting': dict(
        headline='House painting and repairs in {city}',
        services=[('Interior painting', 'Walls, ceilings, trim and doors done clean and neat.'),
                  ('Exterior painting', 'Houses and buildings prepped and painted to last.'),
                  ('Drywall repair', 'Holes, cracks and water damage patched smooth.'),
                  ('Cabinet painting', 'Kitchen and bath cabinets refreshed for less than new.'),
                  ('Stucco & wood repair', 'Damaged stucco and rotted wood fixed before painting.'),
                  ('Small repairs', 'The little fixes around the house, done right.')],
        icon='<rect x="3" y="3" width="14" height="6" rx="1"/><path d="M17 6h3v5H11v3M9 14h4v7H9z"/>'),
    'plumbing': dict(
        headline='Plumbing repairs in {city} and nearby',
        services=[('Leak repair', 'Leaking pipes, faucets and fixtures found and fixed.'),
                  ('Drain cleaning', 'Clogged sinks, tubs, toilets and main lines cleared.'),
                  ('Water heaters', 'Tank and tankless water heaters repaired and installed.'),
                  ('Toilets & faucets', 'Running toilets and dripping faucets repaired or replaced.'),
                  ('Repiping', 'Old or failing pipes replaced.'),
                  ('Emergency calls', 'Burst pipes and backups handled fast.')],
        icon='<path d="M4 4h6v4h6a4 4 0 0 1 4 4v3h-4v-3h-6v4H4z"/><path d="M18 19v2"/>'),
    'landscaping': dict(
        headline='Gardening and landscaping in {city}',
        services=[('Weekly gardening', 'Mowing, edging, blowing and trimming every week.'),
                  ('Yard clean-ups', 'Overgrown yards cleared and hauled away.'),
                  ('Hedge & shrub trimming', 'Hedges and bushes shaped and kept neat.'),
                  ('Sprinklers', 'Sprinkler repairs and timer adjustments.'),
                  ('Planting & sod', 'New plants, flowers, sod and mulch.'),
                  ('Landscape updates', 'Fresh looks for front and back yards.')],
        icon='<path d="M7 20h10M12 20v-8m0 0c-3 0-5-2-5-5 3 0 5 2 5 5zm0 0c3 0 5-2 5-5-3 0-5 2-5 5z"/>'),
    'handyman': dict(
        headline='Handyman services in {city}',
        services=[('Home repairs', 'Doors, drywall, fixtures and the small fixes on your list.'),
                  ('Installations', 'TVs, shelves, light fixtures, fans and hardware put up right.'),
                  ('Carpentry', 'Trim, baseboards, fences and small wood projects.'),
                  ('Painting & touch-ups', 'Rooms, doors and trim painted clean.'),
                  ('Furniture assembly', 'Furniture and outdoor sets assembled for you.'),
                  ('Rental & move-out fixes', 'Getting a home ready for a new tenant or a sale.')],
        icon='<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.5-.5-.5-2.5z"/>'),
    'roofing': dict(
        headline='Roofing in {city} and nearby',
        services=[('Roof repair', 'Leaks, broken shingles and tiles fixed.'),
                  ('Re-roofing', 'Old roofs torn off and replaced.'),
                  ('Shingle & tile roofs', 'Asphalt shingle and tile roofs installed.'),
                  ('Flat roofs', 'Flat and low-slope roofs coated and repaired.'),
                  ('Roof inspections', 'Know what shape your roof is in before the rain.'),
                  ('Gutters', 'Gutters cleaned, repaired and installed.')],
        icon='<path d="M3 12l9-8 9 8M5 10v10h14V10M10 20v-6h4v6"/>'),
}

PROSPECTS = [
    dict(slug='ramirez-concrete', name='Ramirez Concrete', trade='concrete', city='Norwalk', phone='(562) 603-2564',
         rating='5.0', reviews='104', yelp='https://www.yelp.com/biz/ramirez-concrete-norwalk',
         area=['Norwalk', 'Downey', 'Bellflower', 'Cerritos', 'Santa Fe Springs', 'Whittier', 'La Mirada', 'Artesia'],
         c1='#1f2937', c2='#f97316', soft='#fff7ed'),
    dict(slug='pearloga-tree-service', name='Pearloga Tree Service', trade='tree', city='Long Beach', phone='(562) 740-9476',
         rating='5.0', reviews='199', yelp='https://www.yelp.com/biz/pearloga-tree-service-long-beach',
         area=['Long Beach', 'Lakewood', 'Signal Hill', 'Seal Beach', 'Los Alamitos', 'Bellflower', 'Paramount', 'Carson'],
         c1='#14532d', c2='#84cc16', soft='#f0fdf4'),
    dict(slug='als-tree-care', name="Al's Tree Care", trade='tree', city='Norwalk', phone='(323) 505-5569',
         rating='5.0', reviews='155', yelp='https://www.yelp.com/biz/al-s-tree-care-norwalk-3',
         area=['Norwalk', 'Downey', 'Bellflower', 'Cerritos', 'Whittier', 'Santa Fe Springs', 'Pico Rivera', 'La Mirada'],
         c1='#064e3b', c2='#34d399', soft='#ecfdf5'),
    dict(slug='octavios-tree-service', name="Octavio's Tree Service", trade='tree', city='Long Beach', phone='(562) 480-3818',
         rating='4.8', reviews='495', yelp='https://www.yelp.com/biz/octavios-tree-service-long-beach-2',
         area=['Long Beach', 'Lakewood', 'Signal Hill', 'Paramount', 'Compton', 'Carson', 'Bellflower', 'Seal Beach'],
         c1='#3f2a14', c2='#eab308', soft='#fefce8'),
    dict(slug='top-unit-tree-service', name='Top Unit Tree Service', trade='tree', city='Norwalk', phone='(562) 573-3586',
         rating='4.8', reviews='248', yelp='https://www.yelp.com/biz/top-unit-tree-service-norwalk',
         area=['Norwalk', 'Downey', 'Cerritos', 'Bellflower', 'Artesia', 'Lakewood', 'Whittier', 'La Mirada'],
         c1='#1e3a5f', c2='#22c55e', soft='#f0f9ff'),
    dict(slug='johnny-and-anayas-wrought-iron-works', name="Johnny & Anaya's Wrought Iron Works", trade='fence', city='Long Beach', phone='(562) 826-2575',
         rating='4.5', reviews='176', yelp='https://www.yelp.com/biz/johnny-and-anayas-wrought-iron-works-long-beach-7',
         area=['Long Beach', 'Lakewood', 'Signal Hill', 'Paramount', 'Bellflower', 'Compton', 'Carson', 'Seal Beach'],
         c1='#1c1917', c2='#f59e0b', soft='#fffbeb'),
    dict(slug='quans-pool', name="Quan's Pool", trade='pool', city='Westminster', phone='(714) 227-5665',
         rating='4.7', reviews='143', yelp='https://www.yelp.com/biz/quans-pool-westminster-2',
         area=['Westminster', 'Garden Grove', 'Fountain Valley', 'Huntington Beach', 'Midway City', 'Seal Beach', 'Santa Ana', 'Cypress'],
         c1='#0c4a6e', c2='#38bdf8', soft='#f0f9ff'),
    dict(slug='cleaning-by-bia', name='Cleaning by Bia', trade='cleaning', city='Huntington Beach', phone='(657) 502-6629',
         rating='4.9', reviews='68', yelp='https://www.yelp.com/biz/cleaning-by-bia-huntington-beach',
         area=['Huntington Beach', 'Fountain Valley', 'Westminster', 'Costa Mesa', 'Seal Beach', 'Newport Beach', 'Garden Grove', 'Sunset Beach'],
         c1='#4c1d95', c2='#f0abfc', soft='#faf5ff'),
    dict(slug='affordable-painting-and-repair', name='Affordable Painting & Repair', trade='painting', city='Westminster', phone='(714) 824-0668',
         rating='5.0', reviews='64', yelp='https://www.yelp.com/biz/affordable-painting-and-repair-westminster',
         area=['Westminster', 'Garden Grove', 'Fountain Valley', 'Huntington Beach', 'Santa Ana', 'Cypress', 'Stanton', 'Seal Beach'],
         c1='#1e3a8a', c2='#facc15', soft='#eff6ff'),
    dict(slug='quality-plumbing', name='Quality Plumbing', trade='plumbing', city='Bellflower', phone='(562) 867-5155',
         rating='4.1', reviews='29', yelp='https://www.yelp.com/biz/quality-plumbing-bellflower',
         area=['Bellflower', 'Downey', 'Lakewood', 'Paramount', 'Norwalk', 'Cerritos', 'Artesia', 'Long Beach'],
         c1='#0f172a', c2='#3b82f6', soft='#eff6ff'),
    dict(slug='tonys-gardening-services', name="Tony's Gardening Services", trade='landscaping', city='Long Beach', phone='(562) 367-1814',
         rating='4.4', reviews='24', yelp='https://www.yelp.com/biz/tonys-gardening-services-long-beach',
         area=['Long Beach', 'Lakewood', 'Signal Hill', 'Seal Beach', 'Bellflower', 'Paramount', 'Los Alamitos', 'Carson'],
         c1='#14532d', c2='#a3e635', soft='#f7fee7'),
    dict(slug='armandos-gardening-service', name='Armandos Gardening Service', trade='landscaping', city='Downey', phone='(323) 240-9180',
         rating='3.8', reviews='19', yelp='https://www.yelp.com/biz/armandos-gardening-service-downey',
         area=['Downey', 'Norwalk', 'Bellflower', 'Pico Rivera', 'Whittier', 'South Gate', 'Bell Gardens', 'Paramount'],
         c1='#365314', c2='#bef264', soft='#f7fee7'),
    dict(slug='ponces-cleaning-service', name="Ponce's Cleaning Service", trade='cleaning', city='Garden Grove', phone='(714) 643-3505',
         rating='4.9', reviews='18', yelp='https://www.yelp.com/biz/ponces-cleaning-service-garden-grove-2',
         area=['Garden Grove', 'Westminster', 'Anaheim', 'Santa Ana', 'Fountain Valley', 'Stanton', 'Cypress', 'Orange'],
         c1='#134e4a', c2='#5eead4', soft='#f0fdfa'),
    dict(slug='ak-handyman-services', name='AK Handyman Services', trade='handyman', city='Cypress', phone='(657) 616-0669',
         rating='5.0', reviews='17', yelp='https://www.yelp.com/biz/ak-handyman-services-cypress-2',
         area=['Cypress', 'Los Alamitos', 'La Palma', 'Buena Park', 'Garden Grove', 'Stanton', 'Westminster', 'Long Beach'],
         c1='#7c2d12', c2='#fb923c', soft='#fff7ed'),
    dict(slug='keep-it-clean-pool-service', name='Keep It Clean Pool Service', trade='pool', city='Cypress', phone='(714) 809-7108',
         rating='4.7', reviews='13', yelp='https://www.yelp.com/biz/keep-it-clean-pool-service-cypress',
         area=['Cypress', 'Los Alamitos', 'La Palma', 'Buena Park', 'Garden Grove', 'Seal Beach', 'Rossmoor', 'Long Beach'],
         c1='#075985', c2='#22d3ee', soft='#ecfeff'),
    dict(slug='s-and-w-roofing-corporation', name='S & W Roofing Corporation', trade='roofing', city='Norwalk', phone='(323) 803-3386',
         rating='3.7', reviews='26', yelp='https://www.yelp.com/biz/s-and-w-roofing-corporation-norwalk',
         area=['Norwalk', 'Downey', 'Bellflower', 'Cerritos', 'Whittier', 'Santa Fe Springs', 'La Mirada', 'Lakewood'],
         c1='#7f1d1d', c2='#fca5a5', soft='#fef2f2'),
    dict(slug='silvas-concrete', name="Silva's Concrete", trade='concrete', city='Downey', phone='(562) 250-9068',
         rating='5.0', reviews='6', yelp='https://www.yelp.com/biz/silva-s-concrete-downey',
         area=['Downey', 'Norwalk', 'Bellflower', 'Pico Rivera', 'Whittier', 'Paramount', 'South Gate', 'Lakewood'],
         c1='#292524', c2='#fb923c', soft='#fff7ed'),
    dict(slug='harris-handyworks', name='Harris Handyworks', trade='handyman', city='Norwalk', phone='(949) 505-5017',
         rating='5.0', reviews='9', yelp='https://www.yelp.com/biz/harris-handyworks-norwalk',
         area=['Norwalk', 'Downey', 'Cerritos', 'Bellflower', 'La Mirada', 'Santa Fe Springs', 'Whittier', 'Artesia'],
         c1='#1e293b', c2='#f97316', soft='#fff7ed'),
    dict(slug='edels-landscaping-and-maintenance', name="Edel's Landscaping & Maintenance", trade='landscaping', city='Huntington Beach', phone='(714) 760-0901',
         rating='4.5', reviews='8', yelp='https://www.yelp.com/biz/edels-landscaping-and-maintenance-huntington-beach-3',
         area=['Huntington Beach', 'Fountain Valley', 'Westminster', 'Costa Mesa', 'Seal Beach', 'Garden Grove', 'Newport Beach', 'Sunset Beach'],
         c1='#166534', c2='#86efac', soft='#f0fdf4'),
    dict(slug='jose-raymundo-gardening', name='Jose Raymundo Gardening', trade='landscaping', city='Garden Grove', phone='(714) 365-4420',
         rating='4.2', reviews='5', yelp='https://www.yelp.com/biz/jose-raymundo-gardening-garden-grove',
         area=['Garden Grove', 'Westminster', 'Santa Ana', 'Anaheim', 'Fountain Valley', 'Stanton', 'Orange', 'Cypress'],
         c1='#3f6212', c2='#d9f99d', soft='#f7fee7'),
    dict(slug='reyes-lawn-maintenance', name='Reyes Lawn Maintenance', trade='landscaping', city='Bellflower', phone='(562) 348-7884',
         rating='5.0', reviews='2', yelp='https://www.yelp.com/biz/reyes-lawn-maintenance-bellflower',
         area=['Bellflower', 'Lakewood', 'Downey', 'Paramount', 'Norwalk', 'Cerritos', 'Artesia', 'Long Beach'],
         c1='#14532d', c2='#4ade80', soft='#f0fdf4'),
    dict(slug='hugos-gardening-service', name="Hugo's Gardening Service", trade='landscaping', city='Huntington Beach', phone='(714) 727-5644',
         rating='5.0', reviews='2', yelp='https://www.yelp.com/biz/hugos-gardening-service-huntington-beach',
         area=['Huntington Beach', 'Fountain Valley', 'Westminster', 'Costa Mesa', 'Seal Beach', 'Garden Grove', 'Sunset Beach', 'Newport Beach'],
         c1='#064e3b', c2='#6ee7b7', soft='#ecfdf5'),
    dict(slug='davids-landscaping', name="David's Landscaping", trade='landscaping', city='Bellflower', phone='(562) 939-0820',
         rating='0', reviews='0', yelp='https://www.yelp.com/biz/david-s-landscaping-bellflower',
         area=['Bellflower', 'Lakewood', 'Downey', 'Paramount', 'Norwalk', 'Cerritos', 'Artesia', 'Long Beach'],
         c1='#1a2e05', c2='#a3e635', soft='#f7fee7'),
    dict(slug='the-lakewood-handyman', name='The Lakewood Handyman', trade='handyman', city='Lakewood', phone='(562) 743-9727',
         rating='5.0', reviews='1', yelp='https://www.yelp.com/biz/the-lakewood-handyman-lakewood',
         area=['Lakewood', 'Long Beach', 'Bellflower', 'Cerritos', 'Artesia', 'Hawaiian Gardens', 'Signal Hill', 'Paramount'],
         c1='#172554', c2='#fbbf24', soft='#eff6ff'),
    dict(slug='all-in-one-pool-and-spa', name='All In One Pool & Spa Cleaning & Repair', trade='pool', city='Cypress', phone='(714) 482-5405',
         rating='3.7', reviews='3', yelp='https://www.yelp.com/biz/all-in-one-pool-and-spa-cleaning-and-repair-cypress',
         area=['Cypress', 'Los Alamitos', 'La Palma', 'Buena Park', 'Garden Grove', 'Seal Beach', 'Rossmoor', 'Long Beach'],
         c1='#164e63', c2='#67e8f9', soft='#ecfeff'),
    dict(slug='jesus-lawn-maintenance', name='Jesus Lawn Maintenance', trade='landscaping', city='Bellflower', phone='(562) 287-4757',
         rating='4.6', reviews='81', yelp='https://www.yelp.com/biz/jesus-lawn-maintenance-bellflower',
         area=['Bellflower', 'Downey', 'Norwalk', 'Lakewood', 'Paramount', 'Cerritos', 'Artesia', 'Long Beach'],
         c1='#14532d', c2='#4ade80', soft='#f0fdf4'),
    dict(slug='lopez-gardening-services', name='Lopez Gardening Services', trade='landscaping', city='Whittier', phone='(562) 325-4586',
         rating='4.8', reviews='80', yelp='https://www.yelp.com/biz/lopez-gardening-services-whittier-2',
         area=['Whittier', 'Pico Rivera', 'Santa Fe Springs', 'La Habra', 'Norwalk', 'Downey', 'La Mirada', 'Montebello'],
         c1='#365314', c2='#bef264', soft='#f7fee7'),
    dict(slug='faithwood-landscaping', name='Faithwood Landscaping', trade='landscaping', city='Norwalk', phone='(562) 794-4115',
         rating='4.5', reviews='39', yelp='https://www.yelp.com/biz/faithwood-landscaping-norwalk-3',
         area=['Norwalk', 'Downey', 'Bellflower', 'Cerritos', 'Santa Fe Springs', 'Whittier', 'La Mirada', 'Artesia'],
         c1='#064e3b', c2='#6ee7b7', soft='#ecfdf5'),
    dict(slug='perezify-oc-landscape', name='Perezify OC Landscape', trade='landscaping', city='Santa Ana', phone='(202) 213-6130',
         rating='4.7', reviews='23', yelp='https://www.yelp.com/biz/perezify-oc-landscape-santa-ana-5',
         area=['Santa Ana', 'Orange', 'Tustin', 'Garden Grove', 'Costa Mesa', 'Fountain Valley', 'Irvine', 'Anaheim'],
         c1='#1a2e05', c2='#a3e635', soft='#f7fee7'),
    dict(slug='arteagas-garden-service', name="Arteaga's Garden Service", trade='landscaping', city='Buena Park', phone='(714) 860-6144',
         rating='4.8', reviews='52', yelp='https://www.yelp.com/biz/arteagas-garden-service-buena-park-2',
         area=['Buena Park', 'Anaheim', 'Fullerton', 'La Palma', 'Cypress', 'Cerritos', 'La Mirada', 'Stanton'],
         c1='#14532d', c2='#4ade80', soft='#f0fdf4'),
    dict(slug='jg-lawn-care', name='JG Lawn Care', trade='landscaping', city='Compton', phone='(213) 858-2018',
         rating='4.2', reviews='16', yelp='https://www.yelp.com/biz/jg-lawn-care-compton',
         area=['Compton', 'Lynwood', 'Paramount', 'Carson', 'Long Beach', 'South Gate', 'Gardena', 'Bellflower'],
         c1='#365314', c2='#bef264', soft='#f7fee7'),
    dict(slug='ace-greencare', name='Ace GreenCare', trade='landscaping', city='Long Beach', phone='(562) 276-8406',
         rating='4.9', reviews='62', yelp='https://www.yelp.com/biz/ace-greencare-long-beach-2',
         area=['Long Beach', 'Lakewood', 'Signal Hill', 'Seal Beach', 'Los Alamitos', 'Bellflower', 'Paramount', 'Carson'],
         c1='#064e3b', c2='#6ee7b7', soft='#ecfdf5'),
    dict(slug='munoz-construction', name='Munoz Construction', trade='concrete', city='Fountain Valley', phone='(714) 595-8229',
         rating='4.9', reviews='86', yelp='https://www.yelp.com/biz/munoz-construction-fountain-valley',
         area=['Fountain Valley', 'Huntington Beach', 'Westminster', 'Costa Mesa', 'Santa Ana', 'Garden Grove', 'Newport Beach', 'Irvine'],
         c1='#1f2937', c2='#f97316', soft='#fff7ed'),
    dict(slug='am-masonry-and-concrete', name='AM Masonry & Concrete', trade='concrete', city='Anaheim', phone='(657) 527-3010',
         rating='4.9', reviews='50', yelp='https://www.yelp.com/biz/am-masonry-and-concrete-anaheim-7',
         area=['Anaheim', 'Fullerton', 'Orange', 'Garden Grove', 'Buena Park', 'Placentia', 'Stanton', 'Santa Ana'],
         c1='#292524', c2='#fb923c', soft='#fff7ed'),
    dict(slug='everything-concrete', name='Everything Concrete', trade='concrete', city='South Gate', phone='(323) 372-5949',
         rating='5.0', reviews='1', yelp='https://www.yelp.com/biz/everything-concrete-south-gate',
         area=['South Gate', 'Lynwood', 'Downey', 'Huntington Park', 'Bell Gardens', 'Cudahy', 'Paramount', 'Bell'],
         c1='#1e293b', c2='#f97316', soft='#fff7ed'),
    dict(slug='flawless-tree-care', name='Flawless Tree Care', trade='tree', city='Whittier', phone='(562) 321-7444',
         rating='5.0', reviews='53', yelp='https://www.yelp.com/biz/flawless-tree-care-whittier',
         area=['Whittier', 'Pico Rivera', 'Santa Fe Springs', 'La Habra', 'Norwalk', 'Downey', 'La Mirada', 'Montebello'],
         c1='#14532d', c2='#84cc16', soft='#f0fdf4'),
    dict(slug='vazquez-tree-service', name='Vazquez Tree Service', trade='tree', city='Whittier', phone='(562) 282-6517',
         rating='4.9', reviews='61', yelp='https://www.yelp.com/biz/vazquez-tree-service-whittier',
         area=['Whittier', 'Pico Rivera', 'Santa Fe Springs', 'La Habra', 'Norwalk', 'Downey', 'La Mirada', 'Montebello'],
         c1='#3f2a14', c2='#eab308', soft='#fefce8'),
    dict(slug='tree-services-flores', name='Tree Services Flores', trade='tree', city='Garden Grove', phone='(714) 206-6023',
         rating='5.0', reviews='160', yelp='https://www.yelp.com/biz/tree-services-flores-garden-grove-2',
         area=['Garden Grove', 'Westminster', 'Santa Ana', 'Anaheim', 'Fountain Valley', 'Stanton', 'Orange', 'Huntington Beach'],
         c1='#064e3b', c2='#34d399', soft='#ecfdf5'),
    dict(slug='dr-rogers-tree-service', name='Dr Rogers Tree Service', trade='tree', city='Bellflower', phone='(562) 608-5232',
         rating='4.8', reviews='138', yelp='https://www.yelp.com/biz/dr-rogers-tree-service-bellflower-5',
         area=['Bellflower', 'Downey', 'Norwalk', 'Lakewood', 'Paramount', 'Cerritos', 'Artesia', 'Long Beach'],
         c1='#1e3a5f', c2='#22c55e', soft='#f0f9ff'),
    dict(slug='eduardo-tree-service', name='Eduardo Tree Service', trade='tree', city='Pico Rivera', phone='(323) 867-7355',
         rating='3.4', reviews='42', yelp='https://www.yelp.com/biz/eduardo-tree-service-pico-rivera',
         area=['Pico Rivera', 'Whittier', 'Montebello', 'Downey', 'Santa Fe Springs', 'Bell Gardens', 'Commerce', 'Norwalk'],
         c1='#14532d', c2='#84cc16', soft='#f0fdf4'),
    dict(slug='a-m-fence-works', name='A-M Fence Works', trade='fence', city='Santa Ana', phone='(714) 675-4576',
         rating='4.7', reviews='39', yelp='https://www.yelp.com/biz/a-m-fence-works-santa-ana',
         area=['Santa Ana', 'Orange', 'Tustin', 'Garden Grove', 'Costa Mesa', 'Fountain Valley', 'Irvine', 'Anaheim'],
         c1='#1c1917', c2='#f59e0b', soft='#fffbeb'),
    dict(slug='marquez-metal-fabrications', name='Marquez Metal Fabrications', trade='fence', city='Long Beach', phone='(562) 336-2396',
         rating='4.4', reviews='27', yelp='https://www.yelp.com/biz/marquez-metal-fabrications-long-beach',
         area=['Long Beach', 'Lakewood', 'Signal Hill', 'Seal Beach', 'Los Alamitos', 'Bellflower', 'Paramount', 'Carson'],
         c1='#0f172a', c2='#3b82f6', soft='#eff6ff'),
    dict(slug='h-and-c-painting', name='H & C Painting', trade='painting', city='Norwalk', phone='(562) 416-3973',
         rating='4.8', reviews='124', yelp='https://www.yelp.com/biz/h-and-c-painting-norwalk-32',
         area=['Norwalk', 'Downey', 'Bellflower', 'Cerritos', 'Santa Fe Springs', 'Whittier', 'La Mirada', 'Artesia'],
         c1='#4c1d95', c2='#f0abfc', soft='#faf5ff'),
    dict(slug='f-and-d-painting', name='F & D Painting', trade='painting', city='Compton', phone='(323) 331-2400',
         rating='5.0', reviews='24', yelp='https://www.yelp.com/biz/f-and-d-painting-compton',
         area=['Compton', 'Lynwood', 'Paramount', 'Carson', 'Long Beach', 'South Gate', 'Gardena', 'Bellflower'],
         c1='#7f1d1d', c2='#fca5a5', soft='#fef2f2'),
    dict(slug='martins-pro-painting', name='Martins Pro Painting', trade='painting', city='Downey', phone='(562) 455-0242',
         rating='4.7', reviews='88', yelp='https://www.yelp.com/biz/martins-pro-painting-downey-2',
         area=['Downey', 'Norwalk', 'Bellflower', 'Pico Rivera', 'South Gate', 'Paramount', 'Bell Gardens', 'Whittier'],
         c1='#172554', c2='#fbbf24', soft='#eff6ff'),
    dict(slug='speedy-johnnys', name="Speedy Johnny's", trade='handyman', city='Paramount', phone='(562) 257-7022',
         rating='5.0', reviews='5', yelp='https://www.yelp.com/biz/speedy-johnny-s-paramount',
         area=['Paramount', 'Bellflower', 'Lakewood', 'Compton', 'Downey', 'Long Beach', 'Lynwood', 'South Gate'],
         c1='#1e3a8a', c2='#facc15', soft='#eff6ff'),
    dict(slug='gr-handyman', name='GR Handyman', trade='handyman', city='Compton', phone='(323) 873-0674',
         rating='4.8', reviews='90', yelp='https://www.yelp.com/biz/gr-handyman-compton',
         area=['Compton', 'Lynwood', 'Paramount', 'Carson', 'Long Beach', 'South Gate', 'Gardena', 'Bellflower'],
         c1='#7c2d12', c2='#fb923c', soft='#fff7ed'),
    dict(slug='mr-plumber', name='Mr Plumber', trade='plumbing', city='South Gate', phone='(323) 348-6421',
         rating='4.8', reviews='84', yelp='https://www.yelp.com/biz/mr-plumber-south-gate',
         area=['South Gate', 'Lynwood', 'Downey', 'Huntington Park', 'Bell Gardens', 'Cudahy', 'Paramount', 'Bell'],
         c1='#0c4a6e', c2='#38bdf8', soft='#f0f9ff'),
    dict(slug='rosas-general-cleaning', name="Rosa's General Cleaning", trade='cleaning', city='Huntington Park', phone='(323) 424-6450',
         rating='5.0', reviews='15', yelp='https://www.yelp.com/biz/rosa-s-general-cleaning-huntington-park',
         area=['Huntington Park', 'South Gate', 'Bell', 'Maywood', 'Vernon', 'Cudahy', 'Lynwood', 'Bell Gardens'],
         c1='#134e4a', c2='#5eead4', soft='#f0fdfa'),
    dict(slug='first-class-pool-service', name='First Class Pool Service', trade='pool', city='Lakewood', phone='(562) 529-8219',
         rating='4.7', reviews='30', yelp='https://www.yelp.com/biz/first-class-pool-service-lakewood',
         area=['Lakewood', 'Long Beach', 'Bellflower', 'Cerritos', 'Hawaiian Gardens', 'Signal Hill', 'Paramount', 'Los Alamitos'],
         c1='#075985', c2='#22d3ee', soft='#ecfeff'),
]

def tel(p):
    return '+1' + re.sub(r'\D', '', p)

def page(p):
    t = TRADES[p['trade']]
    e = html.escape
    name, city = e(p['name']), e(p['city'])
    stars = '★' * round(float(p['rating']))
    good = float(p['rating']) >= 4.5 and int(p['reviews']) >= 10
    badge = (f'<div class="rating"><span class="s">{stars}</span> {e(p["rating"])} stars · {e(p["reviews"])} reviews on Yelp</div>') if good else ''
    revs = (f'<div class="yelp"><div class="big">{e(p["rating"])}</div><div class="s">{stars}</div><div><b>{e(p["reviews"])} reviews on Yelp</b></div><p><a href="{e(p["yelp"])}" target="_blank" rel="noopener">Read the reviews on Yelp →</a></p></div><p class="note">On the real site, your best reviews from Google and Yelp appear here, with links to leave a new one.</p>') if good else '<h2>Reviews</h2><p class="note">On the real site, your best reviews appear here, and every finished job gets a text asking for a Google review, so your rating keeps growing.</p>'
    svc = ''.join(f'<div class="card"><div class="ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{t["icon"]}</svg></div><h3>{e(a)}</h3><p>{e(b)}</p></div>' for a, b in t['services'])
    area = ''.join(f'<span>{e(c)}</span>' for c in p['area'])
    initials = ''.join(w[0] for w in re.sub(r"[^A-Za-z ]", '', p['name']).split()[:2]).upper()
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>{name}: website preview by JobsitePhone</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
<style>
  :root {{ --c1:{p['c1']}; --c2:{p['c2']}; --soft:{p['soft']}; --ink:#15181d; --muted:#5f6670; --line:#e5e7eb; }}
  * {{ box-sizing:border-box; }}
  body {{ margin:0; font-family:Inter,system-ui,Arial,sans-serif; color:var(--ink); line-height:1.5; }}
  .wrap {{ max-width:1100px; margin:0 auto; padding:0 20px; }}
  .preview {{ background:#111827; color:#fde68a; font-size:14px; font-weight:600; padding:10px 14px; text-align:center; line-height:1.45; }}
  .preview b {{ color:#fff; }} .preview a {{ color:#fff; }}
  header {{ position:sticky; top:0; background:#fff; border-bottom:1px solid var(--line); z-index:5; }}
  .top {{ display:flex; align-items:center; justify-content:space-between; gap:14px; height:72px; }}
  .logo {{ display:flex; align-items:center; gap:12px; font-weight:900; font-size:20px; line-height:1.1; }}
  .logo small {{ display:block; font-weight:600; font-size:12px; color:var(--muted); }}
  .mark {{ width:44px; height:44px; border-radius:12px; background:var(--c1); color:var(--c2); display:grid; place-items:center; font-weight:900; font-size:17px; flex:none; }}
  .call {{ display:inline-flex; align-items:center; gap:8px; background:var(--c1); color:#fff; font-weight:800; text-decoration:none; padding:12px 18px; border-radius:12px; white-space:nowrap; }}
  .hero {{ background:linear-gradient(120deg, var(--c1), color-mix(in srgb, var(--c1) 70%, #000)); color:#fff; padding:76px 0 84px; }}
  .hero h1 {{ font-size:52px; line-height:1.04; margin:0 0 16px; letter-spacing:-.03em; font-weight:900; max-width:780px; }}
  .hero p {{ font-size:20px; opacity:.9; max-width:620px; margin:0 0 28px; }}
  .rating {{ display:inline-flex; gap:10px; align-items:center; background:rgba(255,255,255,.1); border:1px solid rgba(255,255,255,.2); padding:8px 14px; border-radius:999px; font-weight:700; margin-bottom:22px; }}
  .rating .s {{ color:#fbbf24; letter-spacing:2px; }}
  .row {{ display:flex; gap:12px; flex-wrap:wrap; }}
  .btn {{ display:inline-flex; align-items:center; gap:8px; font-weight:800; text-decoration:none; padding:16px 24px; border-radius:12px; font-size:17px; }}
  .btn.a {{ background:var(--c2); color:#111; }} .btn.b {{ border:2px solid rgba(255,255,255,.55); color:#fff; }}
  section {{ padding:68px 0; }}
  h2 {{ font-size:36px; letter-spacing:-.025em; margin:0 0 10px; text-align:center; font-weight:900; }}
  .lead {{ text-align:center; color:var(--muted); font-size:18px; margin:0 auto 38px; max-width:640px; }}
  .svc {{ display:grid; grid-template-columns:repeat(3,1fr); gap:20px; }}
  .card {{ border:1px solid var(--line); border-radius:18px; padding:26px; background:#fff; }}
  .card .ic {{ width:50px; height:50px; border-radius:14px; background:var(--soft); display:grid; place-items:center; margin-bottom:14px; color:var(--c1); }}
  .card .ic svg {{ width:26px; height:26px; }}
  .card h3 {{ margin:0 0 6px; font-size:19px; }} .card p {{ margin:0; color:var(--muted); }}
  .soft {{ background:var(--soft); }}
  .area {{ display:flex; flex-wrap:wrap; gap:10px; justify-content:center; }}
  .area span {{ background:#fff; border:1px solid var(--line); padding:10px 18px; border-radius:999px; font-weight:700; }}
  .yelp {{ max-width:560px; margin:0 auto; text-align:center; border:1px solid var(--line); border-radius:22px; padding:34px; }}
  .yelp .big {{ font-size:56px; font-weight:900; color:var(--c1); line-height:1; }}
  .yelp .s {{ color:#f59e0b; font-size:28px; letter-spacing:3px; margin:6px 0; }}
  .yelp a {{ color:var(--c1); font-weight:700; }}
  .quote {{ background:var(--c1); color:#fff; border-radius:26px; padding:46px; display:grid; grid-template-columns:1fr 1fr; gap:40px; align-items:center; }}
  .quote h2 {{ text-align:left; color:#fff; }} .quote p {{ opacity:.85; font-size:18px; }}
  form {{ display:grid; gap:12px; }}
  input, select, textarea {{ font:inherit; padding:14px; border-radius:10px; border:0; width:100%; }}
  form button {{ background:var(--c2); color:#111; font-weight:900; border:0; padding:16px; border-radius:10px; font-size:17px; cursor:pointer; }}
  .note {{ text-align:center; font-size:13px; color:var(--muted); margin-top:14px; }}
  .pitch {{ background:#111827; color:#e5e7eb; }}
  .pitch h2 {{ color:#fff; }} .pitch .lead {{ color:#cbd5e1; }}
  .pitch .grid {{ display:grid; grid-template-columns:repeat(3,1fr); gap:18px; }}
  .pitch .box {{ background:#1f2937; border-radius:16px; padding:22px; }}
  .pitch .box b {{ color:#fff; display:block; margin-bottom:6px; }}
  .pitch .cta {{ text-align:center; margin-top:30px; }}
  .pitch .cta a {{ display:inline-block; background:#ff6b1a; color:#fff; font-weight:900; text-decoration:none; padding:16px 26px; border-radius:12px; font-size:18px; }}
  footer {{ background:#0b0f14; color:#9ca3af; padding:28px 0; font-size:14px; text-align:center; }}
  .float {{ position:fixed; right:18px; bottom:18px; background:var(--c1); color:#fff; border-radius:999px; padding:14px 20px; font-weight:800; text-decoration:none; box-shadow:0 10px 30px rgba(0,0,0,.25); display:none; }}
  @media (max-width:820px) {{ .svc, .quote, .pitch .grid {{ grid-template-columns:1fr; }} .hero h1 {{ font-size:36px; }} h2 {{ font-size:28px; }} .quote {{ padding:28px 20px; }} .top .call span {{ display:none; }} .float {{ display:block; }} }}
</style>
</head>
<body>
<div class="preview"><b>Website preview</b> made by JobsitePhone for {name}. This is not the official website of {name}, and it isn't live. Like it? <a href="https://jobsitephone.com/start/?b={quote(p['name'])}">Make it yours</a>, call <a href="tel:+15626473168">{DEMO_TEL}</a> or see <a href="https://jobsitephone.com">jobsitephone.com</a>.</div>

<header><div class="wrap top">
  <div class="logo"><div class="mark">{e(initials)}</div><div>{name}<small>{city}, California</small></div></div>
  <a class="call" href="tel:{tel(p['phone'])}"><svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2z"/></svg><span>{e(p['phone'])}</span></a>
</div></header>

<section class="hero"><div class="wrap">
  {badge}
  <h1>{e(t['headline'].format(city=p['city']))}</h1>
  <p>{name} serves homes and businesses in {city} and nearby cities. Call or send a request for an estimate.</p>
  <div class="row"><a class="btn a" href="tel:{tel(p['phone'])}">Call {e(p['phone'])}</a><a class="btn b" href="#quote">Request an estimate</a></div>
</div></section>

<section><div class="wrap">
  <h2>Services</h2>
  <p class="lead">Sample service list for this preview. On the real site we use your exact services, photos and details.</p>
  <div class="svc">{svc}</div>
</div></section>

<section class="soft"><div class="wrap">
  <h2>Where we work</h2>
  <p class="lead">Serving {city} and nearby cities.</p>
  <div class="area">{area}</div>
</div></section>

<section><div class="wrap">
  {revs}
</div></section>

<section style="padding-top:0" id="quote"><div class="wrap"><div class="quote">
  <div><h2>Get an estimate</h2><p>Tell us what you need and we'll get back to you fast. Or call any time: someone always answers.</p></div>
  <form onsubmit="event.preventDefault(); this.innerHTML='<p style=&quot;font-weight:800;font-size:20px&quot;>Preview only: on the live site, {name} gets a text with this request right away.</p>';">
    <input placeholder="Your name" required>
    <input placeholder="Phone number" type="tel" required>
    <textarea rows="3" placeholder="Address or city, and what you need"></textarea>
    <button>Request my estimate</button>
  </form>
</div></div></section>

<section class="pitch"><div class="wrap">
  <h2>What {name} would get with JobsitePhone</h2>
  <p class="lead">This page, live at your own web address, plus a receptionist that answers your phone while you're on the job.</p>
  <div class="grid">
    <div class="box"><b>Your own website</b>Like this one, with your photos, services and reviews. Ready in days.</div>
    <div class="box"><b>24/7 receptionist, English &amp; Spanish</b>Answers the calls you can't, takes the job details and texts them to you.</div>
    <div class="box"><b>Missed-call text back</b>Callers who hang up get a friendly text, so they don't call the next company.</div>
  </div>
  <div class="cta"><a href="https://jobsitephone.com/start/?b={quote(p['name'])}">Make this website yours →</a> <a href="tel:+15626473168" style="background:#1d2128;margin-left:8px">Hear the receptionist: {DEMO_TEL}</a></div>
</div></section>

<footer>Website preview made by JobsitePhone for {name} · Not affiliated with or endorsed by {name} · <a href="https://jobsitephone.com" style="color:#cbd5e1">jobsitephone.com</a></footer>
<a class="float" href="tel:{tel(p['phone'])}">📞 Call now</a>
</body>
</html>
'''

def main():
    for p in PROSPECTS:
        d = os.path.join(ROOT, 'preview', p['slug'])
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, 'index.html'), 'w') as f:
            f.write(page(p))
        print('wrote', p['slug'])
    # Name list for the 'Find your preview' box on jobsitephone.com
    with open(os.path.join(ROOT, 'preview', 'list.js'), 'w') as f:
        f.write('window.PREVIEWS = ' + json.dumps([{'name': p['name'], 'slug': p['slug']} for p in PROSPECTS]) + ';\n')
    with open(os.path.join(ROOT, 'robots.txt'), 'w') as f:
        f.write('User-agent: *\nDisallow: /preview/\nDisallow: /server/\n')

if __name__ == '__main__':
    main()
