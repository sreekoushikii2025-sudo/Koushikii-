// Templates keep order references, deadlines and configured policy windows intact.
export const returnPhrases: Record<string, [string, string]> = {
  "After delivery": ["డెలివరీ తర్వాత", "डिलीवरी के बाद"],
  "Damage or defect claims": ["నష్టం లేదా లోపం గురించి క్లెయిమ్‌లు", "नुकसान या दोष के दावे"],
  "Returns & status updates": ["రిటర్న్‌లు, స్థితి వివరాలు", "वापसी और स्थिति की जानकारी"],
  "Your damage and defect claims": ["నష్టం, లోపాలపై మీ క్లెయిమ్‌లు", "नुकसान और दोष के आपके दावे"],
  "Updates appear here and on each order page. We do not send automatic emails; we will contact you directly if anything is needed.": ["తాజా వివరాలు ఇక్కడ, ప్రతి ఆర్డర్ పేజీలో కనిపిస్తాయి. మేము ఆటోమేటిక్ ఈమెయిల్‌లు పంపము; ఏదైనా అవసరమైతే నేరుగా మిమ్మల్ని సంప్రదిస్తాము.", "अपडेट यहाँ और हर ऑर्डर पेज पर दिखेंगे। हम स्वचालित ईमेल नहीं भेजते; कुछ चाहिए होगा तो आपसे सीधे संपर्क करेंगे।"],
  "No claims yet. If a delivered piece arrives damaged or defective, open that order to report it.": ["ఇంకా క్లెయిమ్‌లు లేవు. అందుకున్న వస్తువు దెబ్బతిని లేదా లోపంతో ఉంటే, ఆ ఆర్డర్ తెరిచి తెలియజేయండి.", "अभी कोई दावा नहीं है। मिला हुआ सामान क्षतिग्रस्त या दोषपूर्ण हो तो उस ऑर्डर को खोलकर बताएँ।"],
  "We accept claims only for items damaged in transit or defective on arrival, within {days} days of delivery. A continuous, unedited unboxing video is required. General returns and exchanges are not accepted.": ["రవాణాలో దెబ్బతిన్న లేదా అందుకునేటప్పుడే లోపం ఉన్న వస్తువులకే, డెలివరీ అయిన {days} రోజుల్లోపు క్లెయిమ్‌లు అంగీకరిస్తాము. ఆపకుండా తీసిన, ఎడిట్ చేయని అన్‌బాక్సింగ్ వీడియో తప్పనిసరి. సాధారణ రిటర్న్‌లు, మార్పిడులు అంగీకరించము.", "केवल परिवहन में क्षतिग्रस्त या मिलते समय दोषपूर्ण सामान के दावे डिलीवरी के {days} दिनों के भीतर स्वीकार हैं। बिना रुके बनाया गया, बिना एडिट किया हुआ अनबॉक्सिंग वीडियो ज़रूरी है। सामान्य वापसी और अदला-बदली स्वीकार नहीं हैं।"],
  "Send the unboxing video and damage claim within {days} days of delivery.": ["డెలివరీ అయిన {days} రోజుల్లోపు అన్‌బాక్సింగ్ వీడియో, నష్టం క్లెయిమ్ పంపండి.", "डिलीवरी के {days} दिनों के भीतर अनबॉक्सिंग वीडियो और नुकसान का दावा भेजें।"],
  "Delivery and its date must be confirmed before a claim can be submitted. Contact Chenetha if you need help.": ["క్లెయిమ్ సమర్పించే ముందు డెలివరీ, దాని తేదీ నిర్ధారణ కావాలి. సహాయం కోసం Chenethaని సంప్రదించండి.", "दावा जमा करने से पहले डिलीवरी और उसकी तारीख की पुष्टि ज़रूरी है। मदद के लिए Chenetha से संपर्क करें।"],
  "Online damage claims are currently closed. Contact Chenetha for help.": ["ప్రస్తుతం ఆన్‌లైన్ నష్టం క్లెయిమ్‌లు మూసివేయబడ్డాయి. సహాయం కోసం Chenethaని సంప్రదించండి.", "ऑनलाइन नुकसान के दावे अभी बंद हैं। मदद के लिए Chenetha से संपर्क करें।"],
  "The damage-claim window has ended, or this payment is not eligible. Contact Chenetha for help.": ["నష్టం క్లెయిమ్ గడువు ముగిసింది లేదా ఈ చెల్లింపుకు అర్హత లేదు. సహాయం కోసం Chenethaని సంప్రదించండి.", "नुकसान के दावे की समय-सीमा समाप्त हो गई है या यह भुगतान पात्र नहीं है। मदद के लिए Chenetha से संपर्क करें।"],
  "Evidence deadline: {date}.": ["ఆధారాలు పంపే గడువు: {date}.", "सबूत भेजने की अंतिम समय-सीमा: {date}."],
  "Claim reference": ["క్లెయిమ్ సూచన", "दावा संदर्भ"],
  "Order": ["ఆర్డర్", "ऑर्डर"],
  "Damaged in transit": ["రవాణాలో దెబ్బతిన్నది", "परिवहन में क्षतिग्रस्त"],
  "Defective on arrival": ["అందుకునేటప్పుడే లోపం ఉంది", "मिलते समय दोषपूर्ण"],
  "filed": ["సమర్పించిన తేదీ", "दर्ज किया गया"],
  "Qty": ["పరిమాణం", "मात्रा"],
  "Your note:": ["మీ వివరణ:", "आपकी टिप्पणी:"],
  "Evidence": ["ఆధారాలు", "सबूत"],
  "Received by us": ["మాకు అందాయి", "हमें मिल गए हैं"],
  "Not required": ["అవసరం లేదు", "ज़रूरी नहीं"],
  "Not yet received · due {date}": ["ఇంకా అందలేదు · గడువు {date}", "अभी नहीं मिले · समय-सीमा {date}"],
  "Return courier": ["తిరుగు రవాణా కొరియర్", "वापसी का कूरियर"],
  "Not booked yet": ["ఇంకా బుక్ చేయలేదు", "अभी बुक नहीं हुआ"],
  "Refund": ["రీఫండ్", "रिफ़ंड"],
  "No refund started": ["ఇంకా రీఫండ్ ప్రారంభించలేదు", "अभी रिफ़ंड शुरू नहीं हुआ"],
  "Track the return parcel": ["తిరుగు పార్సెల్‌ను ట్రాక్ చేయండి", "वापसी का पार्सल ट्रैक करें"],
  "Carrier progress": ["కొరియర్ తాజా వివరాలు", "कूरियर की प्रगति"],
  "Time not supplied by carrier": ["కొరియర్ సమయం తెలియజేయలేదు", "कूरियर ने समय नहीं बताया"],
  "Send the full, unedited unboxing video and clear photos on WhatsApp. Our team confirms receipt by hand, so the status above will change only after we have checked them.": ["పూర్తి, ఎడిట్ చేయని అన్‌బాక్సింగ్ వీడియో, స్పష్టమైన ఫోటోలను WhatsAppలో పంపండి. మా బృందం స్వయంగా పరిశీలించి అందినట్లు నిర్ధారిస్తుంది; వాటిని చూసిన తర్వాతే పైన ఉన్న స్థితి మారుతుంది.", "पूरा, बिना एडिट किया हुआ अनबॉक्सिंग वीडियो और साफ़ फ़ोटो WhatsApp पर भेजें। हमारी टीम खुद जाँचकर मिलने की पुष्टि करती है, इसलिए ऊपर की स्थिति हमारी जाँच के बाद ही बदलेगी।"],
  "Send evidence on WhatsApp": ["WhatsAppలో ఆధారాలు పంపండి", "WhatsApp पर सबूत भेजें"],
  "Open WhatsApp": ["WhatsApp తెరవండి", "WhatsApp खोलें"],
  "Timeline": ["క్రమానుగత వివరాలు", "घटनाक्रम"],
  "Claim {code} recorded.": ["క్లెయిమ్ {code} నమోదైంది.", "दावा {code} दर्ज हो गया।"],
  "Next, send your unboxing video and photos on WhatsApp quoting order {order} and claim {code}.": ["తర్వాత, ఆర్డర్ {order}, క్లెయిమ్ {code} పేర్కొంటూ అన్‌బాక్సింగ్ వీడియో, ఫోటోలను WhatsAppలో పంపండి.", "अब ऑर्डर {order} और दावा {code} बताकर अपना अनबॉक्सिंग वीडियो और फ़ोटो WhatsApp पर भेजें।"],
  "Checking": ["పరిశీలిస్తున్నాం", "जाँच रहे हैं"],
  "No claims on this order.": ["ఈ ఆర్డర్‌పై క్లెయిమ్‌లు లేవు.", "इस ऑर्डर पर कोई दावा नहीं है।"],
  "All items on this order are already covered by claims. Follow their progress above.": ["ఈ ఆర్డర్‌లోని అన్ని వస్తువులపై ఇప్పటికే క్లెయిమ్‌లు ఉన్నాయి. వాటి తాజా వివరాలను పైన చూడండి.", "इस ऑर्डर के सभी सामान पहले से दावों में शामिल हैं। उनकी प्रगति ऊपर देखें।"],
  "Claims open once payment is confirmed and the parcel is delivered.": ["చెల్లింపు నిర్ధారణై, పార్సెల్ డెలివరీ అయిన తర్వాత క్లెయిమ్‌లు చేయవచ్చు.", "भुगतान की पुष्टि और पार्सल की डिलीवरी के बाद दावे खुलेंगे।"],
  "Checking the claim window for this order.": ["ఈ ఆర్డర్ క్లెయిమ్ గడువును పరిశీలిస్తున్నాం.", "इस ऑर्डर के दावे की समय-सीमा जाँच रहे हैं।"],
  "Claims open once the courier confirms delivery.": ["కొరియర్ డెలివరీని నిర్ధారించిన తర్వాత క్లెయిమ్‌లు చేయవచ్చు.", "कूरियर की डिलीवरी पुष्टि के बाद दावे खुलेंगे।"],
  "Report damage or a defect": ["నష్టం లేదా లోపం తెలియజేయండి", "नुकसान या दोष बताएँ"],
  "Which items, and how many?": ["ఏ వస్తువులు, ఎన్ని?", "कौन-सा सामान, कितनी मात्रा?"],
  "Not affected": ["సమస్య లేదు", "प्रभावित नहीं"],
  "Already claimed": ["ఇప్పటికే క్లెయిమ్ చేశారు", "पहले ही दावा किया गया"],
  "{count} of {total}": ["{total}లో {count}", "{total} में से {count}"],
  "What happened?": ["ఏమి జరిగింది?", "क्या हुआ?"],
  "Anything we should know?": ["మాకు తెలియాల్సిన మరేదైనా ఉందా?", "हमें कुछ और बताना चाहेंगे?"],
  "Optional": ["ఐచ్ఛికం", "वैकल्पिक"],
  "Cancel": ["రద్దు చేయండి", "रद्द करें"],
  "Submitting...": ["సమర్పిస్తున్నాం...", "जमा हो रहा है..."],
  "Submit claim": ["క్లెయిమ్ సమర్పించండి", "दावा जमा करें"],
  "Try again": ["మళ్లీ ప్రయత్నించండి", "फिर कोशिश करें"],
  "Choose whether the item was damaged in transit or defective on arrival.": ["వస్తువు రవాణాలో దెబ్బతిన్నదా లేదా అందుకునేటప్పుడే లోపం ఉందా ఎంచుకోండి.", "चुनें कि सामान परिवहन में क्षतिग्रस्त हुआ या मिलते समय दोषपूर्ण था।"],
  "Select at least one item and quantity.": ["కనీసం ఒక వస్తువును, పరిమాణాన్ని ఎంచుకోండి.", "कम से कम एक सामान और मात्रा चुनें।"],
  "We could not submit the claim.": ["క్లెయిమ్ సమర్పించలేకపోయాం.", "दावा जमा नहीं हो सका।"],
  "We could not load your claims.": ["మీ క్లెయిమ్‌లను లోడ్ చేయలేకపోయాం.", "आपके दावे लोड नहीं हो सके।"],
  "Your claim was not confirmed. Submitting again safely reuses the same request.": ["మీ క్లెయిమ్ నిర్ధారణ కాలేదు. మళ్లీ సమర్పిస్తే అదే అభ్యర్థనను సురక్షితంగా ఉపయోగిస్తాము.", "आपके दावे की पुष्टि नहीं हुई। दोबारा जमा करने पर उसी अनुरोध का सुरक्षित रूप से फिर उपयोग होगा।"],
  "Awaiting your video": ["మీ వీడియో కోసం వేచి ఉన్నాం", "आपके वीडियो का इंतज़ार है"],
  "Send your continuous unboxing video and photos on WhatsApp. We confirm receipt manually.": ["ఆపకుండా తీసిన అన్‌బాక్సింగ్ వీడియో, ఫోటోలను WhatsAppలో పంపండి. అందినట్లు మేము స్వయంగా నిర్ధారిస్తాము.", "बिना रुके बनाया गया अनबॉक्सिंग वीडियो और फ़ोटो WhatsApp पर भेजें। हम खुद मिलने की पुष्टि करते हैं।"],
  "Under review": ["సమీక్షలో ఉంది", "समीक्षा हो रही है"],
  "We have your evidence and are reviewing the claim.": ["మీ ఆధారాలు మాకు అందాయి, క్లెయిమ్‌ను సమీక్షిస్తున్నాం.", "हमें आपके सबूत मिल गए हैं और हम दावे की समीक्षा कर रहे हैं।"],
  "Approved": ["ఆమోదించబడింది", "स्वीकृत"],
  "Your claim is approved. We will arrange the return pickup.": ["మీ క్లెయిమ్ ఆమోదించబడింది. తిరుగు పికప్ ఏర్పాటు చేస్తాము.", "आपका दावा स्वीकृत है। हम वापसी के पिकअप की व्यवस्था करेंगे।"],
  "Not approved": ["ఆమోదించబడలేదు", "स्वीकृत नहीं"],
  "This claim was not approved. The reason appears in the timeline below.": ["ఈ క్లెయిమ్ ఆమోదించబడలేదు. కారణం కింద క్రమానుగత వివరాల్లో ఉంది.", "यह दावा स्वीकृत नहीं हुआ। कारण नीचे घटनाक्रम में है।"],
  "Pickup booked": ["పికప్ బుక్ అయింది", "पिकअप बुक हुआ"],
  "A courier pickup has been booked for the returned item.": ["తిరిగి పంపే వస్తువుకు కొరియర్ పికప్ బుక్ అయింది.", "वापस भेजे जाने वाले सामान का कूरियर पिकअप बुक हो गया है।"],
  "Return in transit": ["తిరుగు రవాణాలో ఉంది", "वापसी परिवहन में"],
  "The item is travelling back to us.": ["వస్తువు తిరిగి మా వద్దకు వస్తోంది.", "सामान वापस हमारे पास आ रहा है।"],
  "Reached us": ["మా వద్దకు చేరింది", "हमारे पास पहुँचा"],
  "The courier reports delivery to us. Inspection follows once we have unpacked it.": ["కొరియర్ మా వద్ద డెలివరీ అయినట్లు తెలిపింది. మేము ప్యాకెట్ తెరిచిన తర్వాత తనిఖీ చేస్తాము.", "कूरियर ने हमें डिलीवरी होने की जानकारी दी है। पैकेट खोलने के बाद हम जाँच करेंगे।"],
  "Awaiting inspection": ["తనిఖీ కోసం వేచి ఉంది", "जाँच का इंतज़ार है"],
  "We have the item and will inspect it shortly.": ["వస్తువు మా వద్ద ఉంది, త్వరలో తనిఖీ చేస్తాము.", "सामान हमारे पास है और हम जल्द उसकी जाँच करेंगे।"],
  "Inspection not passed": ["తనిఖీలో ఉత్తీర్ణం కాలేదు", "जाँच में पास नहीं हुआ"],
  "The returned item did not pass inspection. We will contact you.": ["తిరిగి వచ్చిన వస్తువు తనిఖీలో ఉత్తీర్ణం కాలేదు. మిమ్మల్ని సంప్రదిస్తాము.", "वापस आया सामान जाँच में पास नहीं हुआ। हम आपसे संपर्क करेंगे।"],
  "Refund being prepared": ["రీఫండ్ సిద్ధం చేస్తున్నాం", "रिफ़ंड की तैयारी हो रही है"],
  "Inspection passed. A refund will be started soon.": ["తనిఖీలో ఉత్తీర్ణమైంది. త్వరలో రీఫండ్ ప్రారంభిస్తాము.", "जाँच में पास हो गया। जल्द रिफ़ंड शुरू किया जाएगा।"],
  "Refund processing": ["రీఫండ్ ప్రక్రియలో ఉంది", "रिफ़ंड प्रक्रिया में है"],
  "A refund has been started with the payment provider and is not yet settled.": ["చెల్లింపు సంస్థ ద్వారా రీఫండ్ ప్రారంభమైంది, ఇంకా పూర్తికాలేదు.", "भुगतान प्रदाता के साथ रिफ़ंड शुरू हुआ है, अभी पूरा नहीं हुआ है।"],
  "Refunded": ["రీఫండ్ పూర్తయింది", "रिफ़ंड हुआ"],
  "The payment provider confirmed your refund.": ["చెల్లింపు సంస్థ మీ రీఫండ్‌ను నిర్ధారించింది.", "भुगतान प्रदाता ने आपके रिफ़ंड की पुष्टि की है।"],
  "Being checked": ["నిర్ధారిస్తున్నాం", "जाँच जारी है"],
  "We are confirming the refund status with the payment provider. No action is needed from you.": ["చెల్లింపు సంస్థతో రీఫండ్ స్థితిని నిర్ధారిస్తున్నాం. మీరు ఏమీ చేయాల్సిన అవసరం లేదు.", "हम भुगतान प्रदाता से रिफ़ंड की स्थिति की पुष्टि कर रहे हैं। आपको कुछ करने की ज़रूरत नहीं है।"],
  "Closed": ["మూసివేయబడింది", "बंद"],
  "This claim is closed.": ["ఈ క్లెయిమ్ మూసివేయబడింది.", "यह दावा बंद है।"],
  "Your damage or defect claim was received and is waiting for the unboxing video to be reviewed.": ["నష్టం లేదా లోపంపై మీ క్లెయిమ్ అందింది; అన్‌బాక్సింగ్ వీడియో సమీక్ష కోసం వేచి ఉంది.", "नुकसान या दोष का आपका दावा मिल गया है; अनबॉक्सिंग वीडियो की समीक्षा का इंतज़ार है।"],
  "Chenetha confirmed receipt of the unboxing evidence.": ["అన్‌బాక్సింగ్ ఆధారాలు అందినట్లు Chenetha నిర్ధారించింది.", "Chenetha ने अनबॉक्सिंग सबूत मिलने की पुष्टि की है।"],
  "Chenetha confirmed receipt of your returned product.": ["తిరిగి పంపిన వస్తువు అందినట్లు Chenetha నిర్ధారించింది.", "Chenetha ने आपका लौटाया सामान मिलने की पुष्टि की है।"],
  "The reverse pickup was booked with Shiprocket.": ["Shiprocket ద్వారా తిరుగు పికప్ బుక్ అయింది.", "Shiprocket के साथ वापसी का पिकअप बुक हुआ है।"],
  "Your refund was confirmed successful by the payment provider.": ["మీ రీఫండ్ విజయవంతమైనట్లు చెల్లింపు సంస్థ నిర్ధారించింది.", "भुगतान प्रदाता ने आपका रिफ़ंड सफल होने की पुष्टि की है।"],
  "Your refund could not be completed. Chenetha will review the next step.": ["మీ రీఫండ్ పూర్తి కాలేదు. తదుపరి చర్యను Chenetha సమీక్షిస్తుంది.", "आपका रिफ़ंड पूरा नहीं हो सका। Chenetha अगले कदम की समीक्षा करेगा।"],
  "Your refund is being processed. Completion has not yet been confirmed.": ["మీ రీఫండ్ ప్రక్రియలో ఉంది. పూర్తయినట్లు ఇంకా నిర్ధారణ కాలేదు.", "आपका रिफ़ंड प्रक्रिया में है। पूरा होने की पुष्टि अभी नहीं हुई है।"],
  "Chenetha approved the damage claim.": ["నష్టం క్లెయిమ్‌ను Chenetha ఆమోదించింది.", "Chenetha ने नुकसान का दावा स्वीकृत किया है।"],
  "Chenetha declined the damage claim: {reason}": ["నష్టం క్లెయిమ్‌ను Chenetha తిరస్కరించింది: {reason}", "Chenetha ने नुकसान का दावा अस्वीकार किया: {reason}"],
  "Your returned product passed inspection.": ["తిరిగి పంపిన వస్తువు తనిఖీలో ఉత్తీర్ణమైంది.", "आपका लौटाया सामान जाँच में पास हो गया।"],
  "The inspection requires follow-up. Chenetha will contact you.": ["తనిఖీపై తదుపరి పరిశీలన అవసరం. Chenetha మిమ్మల్ని సంప్రదిస్తుంది.", "जाँच के बाद आगे की कार्रवाई ज़रूरी है। Chenetha आपसे संपर्क करेगा।"],
  "Your return has been closed after refund confirmation and customer contact.": ["రీఫండ్ నిర్ధారణ, కస్టమర్‌ను సంప్రదించిన తర్వాత మీ రిటర్న్ మూసివేయబడింది.", "रिफ़ंड की पुष्टि और ग्राहक से संपर्क के बाद आपकी वापसी बंद कर दी गई है।"],
  "Chenetha recorded that you were contacted about this claim.": ["ఈ క్లెయిమ్ గురించి మిమ్మల్ని సంప్రదించినట్లు Chenetha నమోదు చేసింది.", "Chenetha ने दर्ज किया है कि इस दावे के बारे में आपसे संपर्क किया गया।"],
  "Hello Chenetha by Koushikii, I am sending the unboxing video and photos for order {order}, claim {code}.": ["నమస్తే Chenetha by Koushikii, ఆర్డర్ {order}, క్లెయిమ్ {code} కోసం అన్‌బాక్సింగ్ వీడియో, ఫోటోలను పంపుతున్నాను.", "नमस्ते Chenetha by Koushikii, मैं ऑर्डर {order}, दावा {code} के लिए अनबॉक्सिंग वीडियो और फ़ोटो भेज रहा/रही हूँ।"],
  "Sign in to view or manage a damage claim.": ["నష్టం క్లెయిమ్ చూడడానికి లేదా నిర్వహించడానికి సైన్ ఇన్ చేయండి.", "नुकसान का दावा देखने या सँभालने के लिए साइन इन करें।"],
  "Verify an email address to view your damage claims.": ["మీ నష్టం క్లెయిమ్‌లు చూడడానికి ఈమెయిల్ చిరునామాను ధృవీకరించండి.", "नुकसान के दावे देखने के लिए ईमेल पता सत्यापित करें।"],
  "Add and verify an email address to view your claims.": ["మీ క్లెయిమ్‌లు చూడడానికి ఈమెయిల్ చిరునామాను జోడించి ధృవీకరించండి.", "अपने दावे देखने के लिए ईमेल पता जोड़कर सत्यापित करें।"],
  "Add and verify an email address before submitting a claim.": ["క్లెయిమ్ సమర్పించే ముందు ఈమెయిల్ చిరునామాను జోడించి ధృవీకరించండి.", "दावा जमा करने से पहले ईमेल पता जोड़कर सत्यापित करें।"],
  "Your damage claims are temporarily unavailable.": ["మీ నష్టం క్లెయిమ్‌లు తాత్కాలికంగా అందుబాటులో లేవు.", "आपके नुकसान के दावे अभी उपलब्ध नहीं हैं।"],
  "This order could not be found.": ["ఈ ఆర్డర్ కనుగొనలేకపోయాం.", "यह ऑर्डर नहीं मिला।"],
  "Enter the affected item and claim details.": ["సమస్య ఉన్న వస్తువు, క్లెయిమ్ వివరాలను నమోదు చేయండి.", "प्रभावित सामान और दावे की जानकारी भरें।"],
  "This claim request key has already been used.": ["ఈ క్లెయిమ్ అభ్యర్థన కీ ఇప్పటికే ఉపయోగించబడింది.", "इस दावे के अनुरोध की कुंजी पहले ही इस्तेमाल हो चुकी है।"],
  "Only paid orders can be reviewed for a damage claim.": ["చెల్లించిన ఆర్డర్‌లనే నష్టం క్లెయిమ్ కోసం సమీక్షించగలం.", "केवल भुगतान किए गए ऑर्डर की नुकसान के दावे के लिए समीक्षा हो सकती है।"],
  "Delivery is not confirmed yet, or the delivery date could not be verified. Please contact Chenetha for help.": ["డెలివరీ ఇంకా నిర్ధారణ కాలేదు లేదా డెలివరీ తేదీని ధృవీకరించలేకపోయాం. సహాయం కోసం Chenethaని సంప్రదించండి.", "डिलीवरी की पुष्टि अभी नहीं हुई या उसकी तारीख सत्यापित नहीं हो सकी। मदद के लिए Chenetha से संपर्क करें।"],
  "The damage-claim window is currently closed. Please contact Chenetha for help.": ["ప్రస్తుతం నష్టం క్లెయిమ్ గడువు మూసివేయబడింది. సహాయం కోసం Chenethaని సంప్రదించండి.", "नुकसान के दावे की समय-सीमा अभी बंद है। मदद के लिए Chenetha से संपर्क करें।"],
  "The damage-claim window has ended. Please contact Chenetha for help.": ["నష్టం క్లెయిమ్ గడువు ముగిసింది. సహాయం కోసం Chenethaని సంప్రదించండి.", "नुकसान के दावे की समय-सीमा समाप्त हो गई है। मदद के लिए Chenetha से संपर्क करें।"],
  "Choose each affected item only once.": ["సమస్య ఉన్న ప్రతి వస్తువును ఒక్కసారే ఎంచుకోండి.", "हर प्रभावित सामान को केवल एक बार चुनें।"],
  "One or more selected items do not match this order.": ["ఎంచుకున్న ఒకటి లేదా అంతకంటే ఎక్కువ వస్తువులు ఈ ఆర్డర్‌కు చెందినవి కావు.", "चुने गए एक या अधिक सामान इस ऑर्डर से मेल नहीं खाते।"],
  "This claim could not be saved. Please try again.": ["ఈ క్లెయిమ్ దాచలేకపోయాం. మళ్లీ ప్రయత్నించండి.", "यह दावा सहेजा नहीं जा सका। फिर कोशिश करें।"],
  "That quantity is already included in another active claim.": ["ఆ పరిమాణం ఇప్పటికే మరో క్రియాశీల క్లెయిమ్‌లో ఉంది.", "यह मात्रा पहले से किसी अन्य सक्रिय दावे में शामिल है।"],
  "An active claim already includes this item and quantity.": ["ఈ వస్తువు, పరిమాణం ఇప్పటికే క్రియాశీల క్లెయిమ్‌లో ఉన్నాయి.", "यह सामान और मात्रा पहले से एक सक्रिय दावे में शामिल हैं।"],
  "Your damage claim could not be submitted just now.": ["ప్రస్తుతం మీ నష్టం క్లెయిమ్ సమర్పించలేకపోయాం.", "आपका नुकसान का दावा अभी जमा नहीं हो सका।"],
  "pending": ["పెండింగ్‌లో ఉంది", "लंबित"],
  "on hold": ["తాత్కాలికంగా నిలిపివేయబడింది", "अस्थायी रूप से रोका गया"],
  "success": ["విజయవంతమైంది", "सफल"],
  "rejected": ["తిరస్కరించబడింది", "अस्वीकृत"],
  "cancelled": ["రద్దయింది", "रद्द"],
  "reconciliation required": ["స్థితి నిర్ధారణ అవసరం", "स्थिति की पुष्टि ज़रूरी है"],
};

const templates = Object.entries(returnPhrases)
  .filter(([template]) => template.includes("{"))
  .map(([template, values]) => {
    const names: string[] = [];
    const pattern = template.split(/(\{\w+\})/).map(part => {
      if (/^\{\w+\}$/.test(part)) {
        names.push(part);
        return ["{days}", "{count}", "{total}"].includes(part) ? "(\\d+)" : "(.+?)";
      }
      return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }).join("");
    return { names, pattern: new RegExp(`^${pattern}$`), values };
  });

export function translateReturnPhrase(language: "te" | "hi", source: string): string | undefined {
  const index = language === "te" ? 0 : 1;
  if (Object.hasOwn(returnPhrases, source)) return returnPhrases[source][index];
  for (const { names, pattern, values } of templates) {
    const match = source.match(pattern);
    if (match) return values[index].replace(/\{\w+\}/g, name => match[names.indexOf(name) + 1]);
  }
  const retry = " Your claim was not confirmed. Submitting again safely reuses the same request.";
  if (source.endsWith(retry)) {
    const error = source.slice(0, -retry.length);
    return `${translateReturnPhrase(language, error) ?? error} ${returnPhrases[retry.trim()][index]}`;
  }
  return undefined;
}
