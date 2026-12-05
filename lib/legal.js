
'use strict';

// Public policy pages. DRAFTS: they describe what the software does and must be reviewed by a qualified lawyer before publication.

// TopChat Co-Founders and Co-CEOs
const CO_FOUNDERS = [
  {
    name: 'GISUBIZO Marc',
    role: 'Co-Founder & Co-CEO',
    email: 'marcgisubi@gmail.com'
  },
  {
    name: 'IRAKOZE Peace Oreste',
    role: 'Co-Founder & Co-CEO',
    email: 'irakozeking3@gmail.com'
  }
];

// Backward-compatible leadership references
const CEO = CO_FOUNDERS[0];
const CO_CEO = CO_FOUNDERS[1];

const NOTE = 'Draft for legal review: this document describes how TopChat works today. It is not a guarantee of legal compliance. Company registration details, a postal address and the governing law are not stated here because they have not been supplied by the platform owner.';

const S = (h, ...p) => ({ h, p });

const leadership = CO_FOUNDERS.map(
  person => `${person.role}: ${person.name} (${person.email}).`
);

const officialContacts = CO_FOUNDERS.map(
  person => person.email
);

const PAGES = {
  about: {
    title: 'About TopChat',
    description: 'TopChat is a social platform with a feed, stories, reels, messaging, communities, a marketplace and creator tools.',
    sections: [
      S(
        'What TopChat is',
        'TopChat is a social platform where people share posts, stories and reels, chat privately and in groups, join communities, buy and sell in a marketplace, and, when eligible, earn from their content. It runs as a website and can be installed as an app on phones, tablets and computers.'
      ),
      S('Co-Founders & Co-CEOs', ...leadership),
      S('Official contacts', ...officialContacts, 'Use the Contact page to write to us.'),
      S(
        'Company details',
        'Legal entity name, registration number and postal address: to be provided by the platform owner before publication.'
      )
    ]
  },

  privacy: {
    title: 'Privacy Policy',
    description: 'What information TopChat collects, how it is used, who processes it and the choices you have.',
    sections: [
      S('Summary', NOTE),

      S(
        'Information we collect',
        'Account information: full name, username, email address, optional phone number, password (stored only as a salted hash), and profile details you add (photo, bio, website).',
        'Content you create: posts, comments, stories, reels, community posts, product listings, messages and attachments, and voice notes.',
        'Technical information: IP address, browser and device type, and security logs used to protect accounts and apply rate limits.',
        'Payment information: payment status and a reference from the payment provider. TopChat does not store card numbers or mobile-money PINs.'
      ),

      S(
        'How we use information',
        'To run the service, show your content to the people you choose, deliver messages and notifications, process purchases, detect abuse and spam, review reports and copyright claims, and calculate creator eligibility and advertising results.'
      ),

      S(
        'Messages',
        'Direct messages are visible to the participants. Administrators do not read private messages in the normal course of work. Access in exceptional cases (for example a valid legal demand or a safety emergency) is restricted and recorded in an audit log.'
      ),

      S(
        'Service providers',
        'We use third-party providers to operate TopChat, only for the features that are switched on: Supabase (file storage and, where enabled, database/realtime), Groq (AI features — text you send to the AI tools is processed by Groq), email delivery, SMS/OTP, payment providers (MTN MoMo, Airtel Money, PayPal, Stripe, Flutterwave), music and copyright-matching providers, calling/TURN services, and Google (sign-in and analytics, if enabled). Which ones are active depends on the platform configuration.'
      ),

      S(
        'Cookies and similar technologies',
        'We use a secure, HTTP-only session cookie to keep you signed in and local storage on your device for settings such as theme and background. If analytics is enabled by the administrator, analytics cookies or identifiers may be used.'
      ),

      S(
        'Notifications',
        'You can control in-app sounds and notifications in settings. Push notifications are sent only after you allow them in your browser and can be turned off at any time.'
      ),

      S(
        'Retention',
        'We keep your data while your account exists. Deleting your account removes your profile and content from TopChat. Security and audit records, payment records and copies in backups may be kept for the period required for security, accounting and legal reasons. The exact retention periods must be confirmed by the platform owner.'
      ),

      S(
        'Your rights',
        'You can view and edit your profile, download or delete your content, deactivate or delete your account in Settings, and contact us to ask about your data.'
      ),

      S(
        'Security',
        'Passwords are hashed, sessions are HTTP-only, traffic should be served over HTTPS, and administrator access requires multi-factor authentication. No online service can promise perfect security.'
      ),

      S(
        'Children',
        'TopChat is not intended for children under 13 (or the higher minimum age in your country). The minimum age is to be confirmed by the platform owner.'
      ),

      S(
        'International processing',
        'Providers may process data in other countries. Safeguards depend on each provider and on the hosting location chosen by the platform owner.'
      ),

      S('Contact', ...officialContacts)
    ]
  },

  terms: {
    title: 'Terms and Conditions',
    description: 'The rules for using TopChat: accounts, content, copyright, marketplace, payments, monetization and advertising.',
    sections: [
      S('Summary', NOTE),

      S(
        'Accounts',
        'You must provide accurate information, keep your password secret and be responsible for activity on your account. You may not impersonate others or create accounts to evade a suspension.'
      ),

      S(
        'Acceptable use',
        'Do not post unlawful content, harassment, hate, threats, sexual content involving minors, scams, malware, spam, or content that infringes someone else\'s rights. See the Community Guidelines.'
      ),

      S(
        'Your content',
        'You own what you post. You give TopChat a non-exclusive licence to host, display and distribute it to provide the service. You confirm that you have the right to post it.'
      ),

      S(
        'Copyright',
        'See the Copyright Policy. Content that matches copyrighted material may stay visible when allowed, but it cannot earn creator revenue and its views and likes do not count toward monetization eligibility.'
      ),

      S(
        'Moderation',
        'We may remove or restrict content and suspend accounts that break these terms. You can appeal decisions as described in the Content Moderation Policy.'
      ),

      S(
        'Marketplace',
        'Sellers are responsible for their listings, prices, delivery and legal compliance. TopChat provides tools to list, chat, request purchases and pay; it is not the seller. Offers do not change a listed price until the seller acts on them.'
      ),

      S(
        'Payments',
        'A payment counts only after the payment provider confirms it to our server (or, for bank transfers, after an administrator confirms the money arrived). Refunds and payouts are handled as described in the order and wallet screens.'
      ),

      S(
        'Creator monetization',
        'Eligibility thresholds and rates are set by TopChat and may change. Earnings come only from eligible, non-excluded content and are subject to review.'
      ),

      S(
        'Advertising',
        'Advertisers must follow the advertising rules, pay for approved campaigns, and may not run misleading ads. Ads can be rejected or stopped.'
      ),

      S(
        'Suspension and termination',
        'We may suspend or end accounts for violations. You can delete your account at any time.'
      ),

      S(
        'Disclaimers and liability',
        'The service is provided "as is". To the extent the law allows, TopChat is not liable for indirect or consequential losses. Nothing limits liability that cannot be limited by law. Exact wording requires legal review.'
      ),

      S(
        'Disputes',
        'Please contact us first. The governing law and venue are to be provided by the platform owner.'
      ),

      S(
        'Changes',
        'We may update these terms and will show the date of the latest update. Continuing to use TopChat means you accept the changes.'
      ),

      S('Contact', ...officialContacts)
    ]
  },

  guidelines: {
    title: 'Community Guidelines',
    description: 'How to treat others and what is not allowed on TopChat.',
    sections: [
      S('Be respectful', 'No harassment, bullying, threats or hate towards people because of who they are.'),
      S('Keep it safe', 'No content that exploits or endangers children, promotes self-harm or violence, or shares private information about others without permission.'),
      S('Be honest', 'No scams, fake shops, impersonation, spam or misleading advertising.'),
      S('Respect rights', 'Only post material you created or have permission to use.'),
      S('Reporting', 'Use the Report button on any post, comment, account, community or product. Reports are reviewed by moderators.')
    ]
  },

  copyright: {
    title: 'Copyright Policy',
    description: 'How TopChat handles copyrighted material, automatic matching, disputes and monetization.',
    sections: [
      S('Your responsibility', 'Upload only content you own or are licensed to use.'),

      S(
        'Automatic matching',
        'When a copyright-matching provider is configured, uploads are checked against its catalogue. If no provider is configured, content is marked "pending review" or "manual review required" and is not monetized until reviewed. A match is an indicator, not a final legal finding.'
      ),

      S(
        'Effect on monetization',
        'Content flagged for copyright can remain published when the rules otherwise allow it. It earns no revenue, and its views and likes do not count toward monetization eligibility.'
      ),

      S(
        'Disputes',
        'If you believe a flag is wrong (false positive, licensed or original content), submit a dispute from your Creator dashboard with an explanation and evidence. An administrator reviews it, records the decision and, if you are right, restores eligibility.'
      ),

      S(
        'Rights holders',
        `To report infringing content, use the Report button or email ${CEO.email}. Include the link, proof of ownership and your contact details.`
      )
    ]
  },

  moderation: {
    title: 'Content Moderation Policy',
    description: 'How reports, removals, restrictions and appeals work on TopChat.',
    sections: [
      S('Reports', 'Reports from users and automated checks go to the moderation queue. Private messages are not reviewed by default.'),

      S(
        'Actions',
        'Moderators may remove content, restrict its distribution, restrict or suspend accounts, or take no action. Every administrative action is recorded in an audit log.'
      ),

      S(
        'Appeals',
        'You can appeal a decision by contacting us from the Contact page, or through the dispute form for copyright flags. A different reviewer should handle the appeal where possible.'
      )
    ]
  }
};

module.exports = {
  PAGES,
  CEO,
  CO_CEO,
  CO_FOUNDERS
};
