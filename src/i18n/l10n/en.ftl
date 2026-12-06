### Source strings for iNaturalistReactNative
###
### Notes for Translators
### * See https://crowdin.com/project/inaturalistios/discussions/58 for notes
###   on this file format
###
### Notes for Developers
### * GroupComments (comments beginning w/ ##) are not allowed because all
###   strings in this file will be alphabetized and it's impossible to
###   determine where group comments should fit in.
### * Keys should match their content closely but not exceed 100 chars
### * Try to annotate all strings with comments to provide context for
###   translators, especially for fragments and any situation where the
###   meaning is open to interpretation without context
### * Use different strings for synonyms, e.g. stop--noun and stop--verb, as
### * Use double dashes to make keys with the same values in English unique or
###   to otherwise annotate them, e.g. stop--noun or casual--quality-grade
###   these might have different translations in different languages
### * Accessibility hints are used by screen readers to describe what happens
###   when the user interacts with an element
###   (https://developer.apple.com/documentation/uikit/uiaccessibilityelement/1619585-accessibilityhint).
###   The iOS Guidelines defines it as "A string that briefly describes the
###   result of performing an action on the accessibility element." We write
###   them in third person singular ending with a period.

# Subheader under logo in the login screen
A-global-community-for-nature = A global community for nature
# Onboarding Impact screen: body of a story about an invasive lace bug found
# in London
A-London-commuter-noticed-a-tiny-insect = A London commuter noticed a tiny insect and shared a photo on iNaturalist. It turned out to be an invasive species previously not recorded in the area for 18 years.
# Onboarding observation story screen: checklist item completeing "An
# observation is:". Text in tags is bold
a-photo-or-sound-recording = <0>a </0><1>photo</1><0> or </0><1>sound recording</1>
# Onboarding Impact screen: body of a story about a new mantis species found in
# Australia. Text in <1> tags is a scientific name, shown in italics
A-woman-walking-in-her-neighborhood-photographed-a-mantis = <0>A woman walking in her neighborhood photographed a mantis, and it turned out to be a species completely new to science — now named </0><1>Inimia nat</1><0>, or </0><1>I. nat</1><0> for short.</0>
# Header for a general description, e.g. of a user, or of iNaturalist itself
ABOUT = ABOUT
ABOUT-COLLECTION-PROJECTS = ABOUT COLLECTION PROJECTS
ABOUT-INATURALIST = ABOUT INATURALIST
# About the Data Quality Assessment
ABOUT-THE-DQA = ABOUT THE DQA
About-the-DQA-description = The Quality Grade summarizes the accuracy, precision, completeness, relevance, and appropriateness of an iNaturalist observation as biodiversity data. Some attributes are automatically determined, while others are subject to a vote by iNat users. iNaturalist shares licensed "Research Grade" observations with a number of data partners for use in science and conservation.
ABOUT-TRADITIONAL-PROJECTS = ABOUT TRADITIONAL PROJECTS
ABOUT-UMBRELLA-PROJECTS = ABOUT UMBRELLA PROJECTS
# Label for a taxon when a user prefers to see or hear the common name first
accessible-comname-sciname = { $commonName } ({ $scientificName })
# Label for a taxon when a user prefers to see or hear the scientific name first
accessible-sciname-comname = { $scientificName } ({ $commonName })
# Alert message shown after account deletion
Account-Deleted = Account Deleted
# Label for button that shows all account settings
ACCOUNT-SETTINGS = ACCOUNT SETTINGS
ACTIVITY = ACTIVITY
# Label for a button that adds a vote of agreement
Add-agreement = Add agreement
ADD-AN-ID = ADD AN ID
Add-an-ID-Later = Add an ID Later
ADD-COMMENT = ADD COMMENT
Add-Date-Time = Add Date/Time
# Label for a button that adds a vote of disagreement
Add-disagreement = Add disagreement
# Label for a button that shows options for adding evidence, e.g. camera,
# photo library, sound, etc
Add-evidence = Add evidence
ADD-EVIDENCE = ADD EVIDENCE
Add-favorite = Add favorite
# Accessibility label for the button on a hotspot card that adds the hotspot to the route
Add-hotspot-to-route = Add hotspot to route
Add-IDs-to-unuploaded-observations = Add IDs to unuploaded observations
Add-Location = Add Location
ADD-LOCATION-FOR-BETTER-IDS = ADD LOCATION FOR BETTER IDS
# Accessibility hint for adding a location to a new obseration in the Match screen new user flow
Add-location-to-refresh-suggestions = Add location to refresh suggestions
# Accessibility label for a button that starts the process of adding an
# observation, e.g. the button in the tab bar
Add-observations = Add observations
Add-optional-notes = Add optional notes
# Button to add another waypoint to a multi-stop route on the Wildlife Hotspots screen
Add-stop = Add stop
ADD-TAXON-FILTER = ADD TAXON FILTER
# Heading over observations an Audio ID clip can be added to
Add-to-observation = Add to observation
ADD-TO-PROJECTS = ADD TO PROJECTS
Add-to-Projects = Add to Projects
Added-to-X-Projects =
    Added to { $count } { $count ->
        [one] Project
       *[other] Projects
    }
Adds-the-clip-to-this-observation = Adds the clip to this observation.
# Hint for a button that adds a vote of agreement
Adds-your-vote-of-agreement = Adds your vote of agreement
# Hint for a button that adds a vote of disagreement
Adds-your-vote-of-disagreement = Adds your vote of disagreement
Adjust-brightness = Adjust brightness
Adjust-zoom = Adjust zoom
# Species game option for a life stage
Adult--life-stage = Adult
ADVANCED-SETTINGS = ADVANCED SETTINGS
Affiliation = Affiliation: { $site }
After-capturing-or-importing-photos-show = After capturing or importing photos, show:
# Label for button that adds an identification of the same taxon as another identification
AGREE = AGREE
# Label for button that adds an identification of the same taxon as another identification
Agree = Agree
AGREE-WITH-ID = AGREE WITH ID?
Agree-with-ID-description = Would you like to agree with the ID and suggest the following identification?
# This is what we call the camera that
# overlays identification suggestions in real time
AI-Camera = AI Camera
# Legend for the crop box the AI detected
AI-detection = AI detection
# Storage category: on-device computer vision model files
AI-models--storage = AI models
AI-models--storage-description = Files the AI Camera uses to identify species offline
All = All
ALL = ALL
All-observation-options--list = All observation options: iNaturalist AI Camera, Standard Camera, Uploading from Photo Library, and Sound Recorder
All-observations = All observations
All-observations-need-a-date-and-location-to-be-used-for-science = All observations need a date and location to be used for science. Please edit observations if they need more information.
All-organisms = All organisms
All-required-fields-have-been-filled = All required fields have been filled
# As in intellectual property rights over a photo or other creative work
all-rights-reserved = all rights reserved
All-taxa = All taxa
All-your-observations-have-been-uploaded = All your observations have been uploaded.
ALLOW-LOCATION-ACCESS = ALLOW LOCATION ACCESS
# Link on the onboarding sign-up email step that opens Login. The <0> part is
# the question and the <1> part is the bold link text.
Already-have-an-account-Log-in = <0>Already have an account? </0><1>Log in</1>
# Button asking if user has an existing iNaturalist account
Already-have-an-iNaturalist-account = Already have an iNaturalist account?
# Display name for the iconic taxa category for amphibia
Amphibians = Amphibians
An-Internet-connection-is-required = An Internet connection is required to load more observations.
# Onboarding observation story screen: introduces a checklist of what makes an
# observation; each item that follows completes this sentence
An-observation-is = An observation is:
# Message shown to the user after they have left the AI camera where they may
# have seen a species suggestion but before they land on the match screen,
# where they might see a better suggestion.
Analyzing-for-the-best-identification = Analyzing for the best identification...
# Progress while measuring a video's motion
Analyzing-motion-x-percent = Analyzing motion… { $percent }%
# Title of a camera tip about insects
Antennae-legs-and-wings = Antennae, legs, and wings
# Option when choosing a value for an date filter that indicates any value is
# acceptable
Any--date = Any
# Option when choosing a value for an Establishment Means filter that
# indicates any value is acceptable
Any--establishment-means = Any
# Option when choosing a value for an media type filter that indicates any
# value is acceptable
Any--media-type = Any
# Option when choosing a value for an project filter that indicates any value
# is acceptable
Any--project = Any
# Option when choosing a value for an quality grade filter that indicates any
# value is acceptable
Any--quality-grade = Any
# Option when choosing a value for an user filter that indicates any value is
# acceptable
Any--user = Any
#  Geoprivacy sheet descriptions
Anyone-using-iNaturalist-can-see = Anyone using iNaturalist can see where this species was observed, and scientists can most easily use it for research.
# Label for a photo's aperture (f-number) in its camera settings
Aperture = Aperture
# Storage category: the installed app itself
App--storage = App
App--storage-description = The app itself, including its offline AI models
APP-LANGUAGE = APP LANGUAGE
# Storage category: app preferences and saved state
App-settings--storage = App settings
App-settings--storage-description = Preferences and saved app state
# Combine pieces of a person's name provided by Apple. See
# https://developer.apple.com/documentation/foundation/nspersonnamecomponents
# for documentation of what the variables mean. The JOIN function will
# combine all the arguments and separate them by the "separator" option. For
# example, JOIN($givenName, $familyName) might result in a string like "Jane
# Doe". You can ommit pieces of the name, or choose not to use the JOIN
# function if you want, but the easiest thing to do is probably just to alter
# the order of the pieces.
apple-full-name = { JOIN($namePrefix, $givenName, $middleName, $nickname, $familyName, $nameSuffix, separator: " ") }
APPLY = APPLY
# Button that writes tracked location history into photos missing GPS EXIF data
Apply-Tracked-Location-to-X-Photos =
    { $count ->
        [one] Apply Tracked Location to { $count } Photo
       *[other] Apply Tracked Location to { $count } Photos
    }
# Month of April
April = April
# Display name for the iconic taxa category for arachnida
Arachnids = Arachnids
Are-you-an-educator = Are you an educator wanting to use iNaturalist with your students?
Are-you-sure-you-want-to-log-out = Are you sure you want to log out of your iNaturalist account? All observations that haven’t been uploaded to iNaturalist will be deleted.
# Accessibility hint for the close button on onboarding steps, which opens a sheet asking whether to exit
Asks-whether-to-exit = Asks whether to exit.
# Onboarding observation story screen: checklist item completing "An
# observation is:". Text in tags is bold
at-the-time-and-place-you-saw-it = <0>at the </0><1>time and place</1><0> you saw it.</0>
attribution-cc-by = some rights reserved (CC BY)
attribution-cc-by-nc = some rights reserved (CC BY-NC)
attribution-cc-by-nc-nd = some rights reserved (CC BY-NC-ND)
attribution-cc-by-nc-sa = some rights reserved (CC BY-NC-SA)
attribution-cc-by-nd = some rights reserved (CC BY-ND)
attribution-cc-by-sa = some rights reserved (CC BY-SA)
# Add-observation option that opens Audio ID, which identifies animals by sound
Audio-ID = Audio ID
# Menu item and screen title for identifying animals by sound
AUDIO-ID = AUDIO ID
# Storage category: short audio clips saved with each Audio ID detection
Audio-ID-clips--storage = Audio ID clips
Audio-ID-clips--storage-description = Short clips of each call Audio ID heard
# Audio ID intro before the species list loads; <0> links to the BirdNET website
Audio-ID-identifies-animals-by-sound-using-BirdNET = Identifies animals by sound, using <0>BirdNET</0>.
# Audio ID intro; <0> links to the list of species, <1> links to the BirdNET website
Audio-ID-identifies-X-animals-by-sound-using-BirdNET =
    Identifies <0>{ $count ->
        [one] { $count } animal
       *[other] { $count } animals
    }</0> by sound, using <1>BirdNET</1>.
Audio-ID-is-only-available-on-iOS = Audio ID is only available on iOS.
# Error from the Audio ID sound model; error is a technical message
Audio-ID-model-error = Model error: { $error }
# Month of August
August = August
# Country name, shown as the location of a story on the onboarding Impact screen
Australia = Australia
# Title of a camera tip about reptiles
Back-and-full-body = Back and full body
# Title of a camera tip about amphibians
Back-of-the-animal = Back of the animal
# Returns user to login screen
BACK-TO-LOGIN = BACK TO LOGIN
# Explanation on observation details for an observation with casual quality grade
Because-this-observation-is-of-a-pet-garden-plant-or-zoo-animal = Because this observation is of a pet, garden plant, or zoo animal, it is not eligible for research grade.
# Display name for the iconic taxa category for aves
Birds = Birds
BLOG = BLOG
# Title of a camera tip about mollusks
Body-parts-and-colors = Body parts and colors
# Explore filter option for an observation's evidence of presence annotation
Bone--evidence = Bone
# Header above the list of storage categories on the storage usage screen
BREAKDOWN--storage = BREAKDOWN
# Accessibility hint for the dimmed overlay on the Audio ID screen
Brightens-the-screen = Brightens the screen.
# Accessibility label for bulk import / photo import button
# These are used by screen readers to label actionable elements iOS: https://developer.apple.com/documentation/uikit/uiaccessibilityelement/1619577-accessibilitylabel
# iOS Guidelines "A string that succinctly identifies the accessibility element." Starts with capital letter, no ending punctuation.
Bulk-importer = Bulk importer
# Onboarding welcome screen: consent shown above the Get Started and Log In
# buttons. <0> is a link to a screen explaining the terms and data licensing
By-continuing-you-agree-to-our-Terms-of-Use-and-Privacy-Policy-Learn-More = By continuing, you agree to our Terms of Use and Privacy Policy. <0>Learn More</0>
By-exiting-changes-not-saved = By exiting, changes to your observation will not be saved.
By-exiting-observation-not-saved = By exiting, your observation will not be saved.
By-exiting-your-observations-not-saved = By exiting, your observations will not be saved. You can save them to your device, or you can delete them.
By-exiting-your-photos-will-not-be-saved = By exiting, your photos will not be saved.
By-exiting-your-recorded-sound-will-not-be-saved = By exiting, your recorded sound will not be saved.
# Button in explore filters to search for species or observations by the signed in user
BY-ME = BY ME
# Lead in to a list including "Get your identifcation verified..." and "Share your observation..."
By-uploading-your-observation-to-iNaturalist-you-can = By uploading your observation to iNaturalist, you can:
# Storage category: cached images and temporary files
Cache--storage = Cache
Cache--storage-description = Downloaded images and temporary files the system can clear
Camera = Camera
# Settings heading for the list of cameras and lenses the user can rename
CAMERA-AND-LENS-NICKNAMES = CAMERA AND LENS NICKNAMES
# Header of the sheet for renaming a camera
Camera-nickname = Camera nickname
# Menu item and screen title for comparing photos of a species taken with different cameras
CAMERA-PAIRS = CAMERA PAIRS
Camera-pairs-explanation = Same species, different camera or lens, similar distance to subject. Max distance difference:
# Label for a button on the camera that opens tips for taking good photos
Camera-tips = Camera tips
# Settings text shown before any photo with a camera or lens was added
Cameras-and-lenses-appear-here-once-you-add-photos = Cameras and lenses appear here once you add photos taken with them.
CANCEL = CANCEL
Cancel = Cancel
# Accessibility label for a button that closes the photo cropper without cropping
Cancel-crop = Cancel crop
Captive-Cultivated = Captive/Cultivated
# Quality grade indicating observation does not quality for Needs ID or
# Research Grade, e.g. missing media, voted out, etc.
Casual--quality-grade = Casual
# Short label for the Creative Commons Attribution license
CC-BY = CC BY
# Short label for the Creative Commons Attribution-NonCommercial license
CC-BY-NC = CC BY-NC
# Short label for the Creative Commons Attribution-NonCommercial-NoDerivatives license
CC-BY-NC-ND = CC BY-NC-ND
# Short label for the Creative Commons Attribution-NonCommercial-ShareAlike license
CC-BY-NC-SA = CC BY-NC-SA
# Short label for the Creative Commons Attribution-NoDerivatives license
CC-BY-ND = CC BY-ND
# Short label for the Creative Commons Attribution-ShareAlike license
CC-BY-SA = CC BY-SA
# Short label for the Creative Commons Zero declaration
CC0 = CC0
CHANGE-APP-LANGUAGE = CHANGE APP LANGUAGE
# Label for a button that changes a selected date
CHANGE-DATE = CHANGE DATE
# Label for a button that changes a selected date
Change-date = Change date
# Label for a button that changes a selected end date
Change-end-date = Change end date
# Label for a button that changes a selected end date
CHANGE-END-DATE = CHANGE END DATE
# Accessibility label for a button that opens settings for the Explore hotspots view
Change-hotspot-settings = Change hotspot settings
# Accessibility label for a button that changes how the Explore life list is sorted
Change-life-list-sort-order = Change life list sort order
# Accessibility label for a button that allows users to sort observations
Change-observations-sort-order = Change observations sort order
# Accessibility label for a button that allows users to sort observers in Explore
Change-observers-sort-order = Change observers sort order
Change-project = Change project
# Accessibility label for the row in Advanced Search naming the saved search whose species are excluded; opens a picker to choose another
Change-saved-search-to-exclude = Change saved search to exclude
# Accessibility label for a button that allows users to sort taxa
Change-species-sort-order = Change species sort order
# Label for a button that changes a selected start date
CHANGE-START-DATE = CHANGE START DATE
# Label for a button that changes a selected start date
Change-start-date = Change start date
# Button in settings that picks a different folder for USB photo import
CHANGE-USB-FOLDER = CHANGE USB FOLDER
Change-user = Change user
# Accessibility label for a button that opens options for the Explore observations view
Change-view-options = Change view options
# Label for a button that cycles through zoom levels for the camera
Change-zoom = Change zoom
# Notification that appears after pressing the reset password button
CHECK-YOUR-EMAIL = CHECK YOUR EMAIL!
Choose-a-date = Choose a date
Choose-a-date-time = Choose a date & time
Choose-a-time = Choose a time
# Label for a text input field during sign up to choose a username
CHOOSE-A-USERNAME = CHOOSE A USERNAME
# Button in the video stabilizer that starts over with a different video
CHOOSE-ANOTHER-VIDEO = CHOOSE ANOTHER VIDEO
Choose-photos = Choose Photos
# Label for button that chooses a folder on a USB drive for photo import
CHOOSE-USB-FOLDER = CHOOSE USB FOLDER
# Accessibility hint for a button that chooses a taxon
Chooses-taxon = Chooses taxon
# Accessibility hint for button that chooses the best suggestion among a list of suggested
# taxa for an identification
Chooses-top-taxon = Chooses top taxon
# Title of a camera tip about crustaceans
Claws-and-legs = Claws and legs
CLEAR-FILTERS = CLEAR FILTERS
# Tips how to take good photos
Clear-photo-of-a-single-living-thing = Clear photo of a single living thing
# Title of the USB import banner while imported photos are deleted from the drive
Clearing-the-storage-device = Clearing the storage device…
# Screen title for one Audio ID sound clip
CLIP--audio-id = CLIP
Clip-saved = Clip saved.
CLOSE = CLOSE
# Label for a button that closes a window or popup
Close = Close
# Accessibility label for a button that closes the permission request screen
Close-permission-request-screen = Close permission request screen
# Label for a button that closes a search interface
Close-search = Close search
# Body of the camera tip "Antennae, legs, and wings" for insects
Close-ups-of-these-including-the-veins-on-clear-wings-help-identifiers-sort-out-similar-groups = Close-ups of these, including the veins on clear wings, help identifiers sort out similar groups.
# Accessibility hint for button that closes the explanation card
Closes-explanation = Closes explanation
# Accessibility hint for button that closes the introductory slides that
# appear when you first install the app
Closes-introduction = Closes introduction
# Accessibility hint for button that closes the help that
Closes-withdraw-id-sheet = Closes "Withdraw ID" sheet
Clusters-of-observations-along-a-route = Clusters of observations along a route you plan
# Heading for a section that describes people and organizations that
# collaborate with iNaturalist
COLLABORATORS = COLLABORATORS
# Accessibility label for the button that collapses the list of route stops on the Wildlife Hotspots screen
Collapse-stops = Collapse stops
Collection-and-Umbrella-Projects = Collection & Umbrella Projects
Collection-Project = Collection Project
# Title of a camera tip about birds
Colors-and-markings = Colors and markings
# Title of a camera tip about fishes
Colors-and-patterns = Colors and patterns
# Button that combines selected observations into a single observation
Combine-Observations = Combine Observations
# Message of an alert confirming that selected observations should be combined
Combine-observations-explanation = Their photos and sounds will be moved into one observation, and the others will be deleted, including any identifications and comments on them.
# Button that combines multiple photos into a single observation
Combine-Photos = Combine Photos
# Title of an alert confirming that selected observations should be combined
Combine-x-observations = Combine { $count } observations?
# Species count following an observation count, e.g. ", 12 species"
comma-X-species =
    { $count ->
        [one] , { $count } species
       *[other] , { $count } species
    }
# Title for a form that let's you enter a comment
COMMENT = COMMENT
# Label for a button that shows options for a comment
Comment-options = Comment options
# Option for showing an observation's common name on its photo
Common-name = Common name
# Label for a setting that shows the common name first
Common-Name-Scientific-Name = Common Name (Scientific Name)
# A taxon's common name followed by its scientific name in parentheses
Common-name-with-scientific-name = { $commonName } ({ $scientificName })
# Tips how to take good photos
common-species-are-great-just-make-sure-the-shot-is-as-sharp-as-possible = common species are great! Just make sure the shot is as sharp as possible and focused on one plant or animal.
# Label for section of ObsDetails with community comments and ids
Community-Discussion = Community Discussion
Community-Guidelines = Community Guidelines
COMMUNITY-GUIDELINES = COMMUNITY GUIDELINES
# Label on match screen for how much confidence there is for a suggestion (i.e. 99% confidence)
Confidence--label = Confidence
# Button that confirms a choice the user has made
CONFIRM = CONFIRM
# Join traditional project after choosing curator coordinate access
CONFIRM-AND-JOIN = CONFIRM & JOIN
Congratulations-You-made-your-first-observation = Congratulations! You made your first observation!
# Onboarding carousel header second screen
Connect-with-expert-naturalists = Connect with expert naturalists
Connect-with-other-naturalists = Connect with other naturalists and engage in conversations.
Connection-problem-Please-try-again-later = Connection problem. Please try again later.
# Explore filter option for an observation's evidence of presence annotation
Construction--evidence = Construction
CONTACT-SUPPORT = CONTACT SUPPORT
Content-Hidden = Content Hidden
# Continue button in onboarding screen
CONTINUE = CONTINUE
# Notification when coordinates have been copied
Coordinates-copied-to-clipboard = Coordinates copied to clipboard
# Button that copies coordinates to the clipboard
Copy-coordinates = Copy Coordinates
# Right to control copies of a creative work; this string may be used as a
# heading to describe general information about rights, attribution, and
# licensing
Copyright = Copyright
# Error message when no camera can be found
Could-not-find-a-camera-on-this-device = Could not find a camera on this device
# Error message when none of the selected photos could be copied off the device
Could-not-import-selected-photos = None of the selected photos could be imported. If they are stored in iCloud, connect to a stronger network and try again.
# Error message when an import stopped partway through, so nothing was created
Could-not-import-your-photos-nothing-was-saved = Your photos could not be imported, so nothing was saved. Please try again.
# Error message when the photo the crop editor was opened for cannot be read
Could-not-open-this-photo-to-crop-it = This photo could not be opened, so there is nothing to crop.
# Error adding an Audio ID clip to an observation; error is a technical message
Couldnt-add-the-sound-error = Couldn't add the sound: { $error }
# Title of an alert shown when combining observations fails
Couldnt-combine-observations = Couldn't combine observations
Couldnt-create-comment = Couldn't create comment
Couldnt-create-identification-error = Couldn't create identification { $error }
Couldnt-create-identification-unknown-error = Couldn't create identification, unknown error.
# Error creating an observation from an Audio ID clip; error is a technical message
Couldnt-create-the-observation-error = Couldn't create the observation: { $error }
Couldnt-delete-observations = Couldn't delete observations
# Shown above Explore results when fetching the latest ones failed; tapping it tries again
Couldnt-load-the-latest-results-Tap-to-try-again = Couldn't load the latest results. Tap to try again.
# Shown when saving the last 15 seconds of Audio ID listening fails
Couldnt-save-the-clip-error = Couldn't save the clip: { $error }
CREATE-AN-ACCOUNT = CREATE AN ACCOUNT
# Button that creates an observation from an Audio ID clip
CREATE-OBSERVATION = CREATE OBSERVATION
Create-observation-with-no-evidence = Create observation with no evidence
# Section header in the video stabilizer for cropping the output
CROP = CROP
CROP-DRAG-HINT = Drag to pan. Pinch to zoom.
# Accessibility label for the button that opens this app's crop editor for a photo
Crop-editor = Crop editor
# Menu item and screen title for the log of photo crops
CROP-LOG = CROP LOG
# Accessibility label for buttons that open the photo cropper, in the photo
# viewer and on Suggestions
Crop-photo = Crop photo
# Button on Suggestions, shown when there are no suggestions, that opens the
# photo cropper so the photo can be cropped
CROP-PHOTO = CROP PHOTO
# Accessibility label for the button that crops a photo to a square of the
# upload size, e.g. "Crop to 2048 × 2048"; size is in pixels
Crop-to-size-by-size = Crop to { $size } × { $size }
# Heading of a section of camera tips about crustaceans
Crustaceans = Crustaceans
# Label for current device location in Wildlife Hotspots tool
Current-location = Current location
DATA-QUALITY = DATA QUALITY
DATA-QUALITY-ASSESSMENT = DATA QUALITY ASSESSMENT
Data-quality-assessment-can-taxon-still-be-confirmed-improved-based-on-the-evidence = Based on the evidence, can the Community Taxon still be improved?
Data-quality-assessment-community-taxon-species-level-or-lower = Community taxon at species level or lower
# Data Quality Assessment section label: whether or not the observation date is accurate
Data-quality-assessment-date-is-accurate = Date is accurate
# Data Quality Assessment section label: whether or not the observation date was specified
Data-quality-assessment-date-specified = Date specified
Data-quality-assessment-description-casual = This observation has not met the conditions for Research Grade status.
Data-quality-assessment-description-needs-id = This observation has not yet met the conditions for Research Grade status:
# Data Quality Assessment explanation when quality is Research Grade
Data-quality-assessment-description-research = It can now be used for research and featured on other websites.
# Data Quality Assessment metric
Data-quality-assessment-evidence-of-organism = Evidence of organism
# Data Quality Assessment metric
Data-quality-assessment-has-photos-or-sounds = Has Photos or Sounds
# Data Quality Assessment metric
Data-quality-assessment-id-supported-by-two-or-more = Has ID supported by two or more
# Data Quality Assessment metric
Data-quality-assessment-location-is-accurate = Location is accurate
# Data Quality Assessment metric
Data-quality-assessment-location-specified = Location specified
# Data Quality Assessment metric
Data-quality-assessment-organism-is-wild = Organism is wild
# Data Quality Assessment metric
Data-quality-assessment-recent-evidence-of-organism = Recent evidence of an organism
# Data Quality Assessment metric
Data-quality-assessment-single-subject = Evidence related to a single subject
# Data Quality Assessment description of the final quality grade when Casual
Data-quality-assessment-title-casual = This observation is Casual Grade
# Data Quality Assessment description of the final quality grade when Needs ID
Data-quality-assessment-title-needs-id = This observation Needs ID
# Data Quality Assessment description of the final quality grade when Research Grade
Data-quality-assessment-title-research = This observation is Research Grade!
# Storage category: the app's local database of observations, taxa and users
Database--storage = Database
Database--storage-description = Observations, taxa and other records kept on this device
# label in project requirements
Date = Date
DATE = DATE
# Label for observations sort order, default option
Date-Added-Newest-Default = Date Added: Newest (Default)
# Label for observations sort order
Date-Added-Oldest = Date Added: Oldest
# Option for showing when an observation was made on its photo
Date-and-time = Date and time
DATE-OBSERVED = DATE OBSERVED
Date-observed = Date observed
Date-observed-header-short = Observed
# Label for observations or species sort order
Date-Observed-Newest = Date Observed: Newest
# Label for observations or species sort order
Date-Observed-Oldest = Date Observed: Oldest
# Label for controls over a range of dates
Date-Range = Date Range
# Label for controls over a range of dates
DATE-RANGE = DATE RANGE
# Express a date range. d1 and d2 can be any expression of dates
date-to-date = { $d1 } - { $d2 }
DATE-UPLOADED = DATE UPLOADED
Date-uploaded = Date uploaded
Date-uploaded-header-short = Uploaded
Date-uploaded-on-header-short = Uploaded on:
# Used when displaying a relative time - in this case, X days ago (e.g. 3d = 3 days ago)
datetime-difference-days = { $count }d
# Used when displaying a relative time - in this case, X hours ago (e.g. 3h = 3 hours ago)
datetime-difference-hours = { $count }h
# Used when displaying a relative time - in this case, X minutes ago (e.g. 3m = 3 minutes ago)
datetime-difference-minutes = { $count }m
# Used when displaying a relative time - in this case, X weeks ago (e.g. 3w = 3 weeks ago)
datetime-difference-weeks = { $count }w
# Medium-length datetime with time zone, e.g. the sample observation in
# onboarding. See complete list of formatting styles at
# https://date-fns.org/v3.6.0/docs/format and time zone formatting
# characters at
# https://github.com/marnusw/date-fns-tz?tab=readme-ov-file#formatintimezone
datetime-format-medium-with-zone = PP · p zzz
# Explore filter option for an observation's evidence of presence annotation
Dead-organism--evidence = Dead organism
# Month of December
December = December
DELETE = DELETE
Delete = Delete
Delete-all-observations = Delete all observations
# Button that deletes an audio clip saved in Audio ID
DELETE-CLIP = DELETE CLIP
Delete-comment = Delete comment
DELETE-COMMENT--question = DELETE COMMENT?
# Button that deletes the current observation in a batch of several observations
Delete-current-observation = Delete current observation
# Accessibility label and dialog title for removing an entry from the crop log
Delete-entry = Delete entry
# Settings option to delete imported photos from the USB drive or SD card
Delete-from-drive = Delete from Drive
# Button that deletes an observation
Delete-observation = Delete observation
DELETE-OBSERVATION--question = DELETE OBSERVATION?
# Button that deletes the selected observations
Delete-Observations = Delete Observations
# Button label or accessibility label for an element that deletes a photo
Delete-photo = Delete photo
Delete-saved-filter = Delete saved filter
Delete-saved-filter-description = { $name } will be removed from your saved filters.
Delete-saved-filter-title = DELETE SAVED FILTER?
Delete-selected-photos = Delete selected photos
Delete-sound = Delete sound
# Title of an alert confirming that selected observations should be deleted
Delete-x-observations =
    Delete { $count ->
        [one] { $count } observation
       *[other] { $count } observations
    }?
# Shows the progress of deletions for X of Y observations, but omits the
# word "observations" so the message won't get cut off on small screens
# Deleting-x-of-y = Deleting { $currentDeleteCount } of { $total }
Deleting-x-of-y--observations =
    Deleting { $currentDeleteCount } { $total ->
        [one] of { $total }
       *[other] of { $total } observations
    }
# Shows the number of observations a user is currently deleting out of total on my observations page
Deleting-x-of-y-observations-2 =
    Deleting { $currentDeleteCount } { $total ->
        [one] observation
       *[other] of { $total } observations
    }
Deselect-all-photos = Deselect all
# Label for section of ObsDetails with information about copyright, upload date, etc.
Details = Details
# Tab label or section title for content that describes further details, e.g.
# the details of an observation
DETAILS = DETAILS
Device-storage-full = Device storage full
Device-storage-full-description = iNaturalist may not be able to save your photos or may crash.
# Button that disables the camera's flash
Disable-flash = Disable flash
# Button that disables the camera to use location for suggestions
Disable-location = Disable location
# Button that turns off close-up focus in the camera
Disable-macro-mode = Disable macro mode
# Disagreement notice with an identificaiton, <0/> will get replaced by a
# taxon name
Disagreement = *@{ $username } disagrees this is <0/>
# Button that discards changes or an item, e.g. a photo
DISCARD = DISCARD
# Button that discards all items, e.g. imported photos
DISCARD-ALL = DISCARD ALL
# Button that discards changes
DISCARD-CHANGES = DISCARD CHANGES
DISCARD-FILTER-CHANGES = DISCARD FILTER CHANGES
DISCARD-MEDIA--question = DISCARD MEDIA?
DISCARD-OBSERVATION = DISCARD OBSERVATION
DISCARD-PHOTOS--question = DISCARD PHOTOS?
# Label for a button that discards a sound recording
DISCARD-RECORDING = DISCARD RECORDING
# Header of a popup confirming that the user wants to discard a sound
# recording
DISCARD-SOUND--question = DISCARD SOUND?
DISCARD-X-OBSERVATIONS =
    { $count ->
        [one] DISCARD OBSERVATION
       *[other] DISCARD { $count } OBSERVATIONS
    }
# Onboarding header (underneath the logo)
DISCOVER-NATURE-AROUND-YOU = DISCOVER NATURE AROUND YOU
# Label for a button that dismisses announcements
Dismiss-announcement = Dismiss announcement
Do-you-know-what-group-this-is-in = Do you know what group this is in?
# Curator hidden-coordinate access when joining a traditional project
Do-you-want-private-coordinates-visible-to-curators = Do you want to make your private/obscured observation coordinates visible to the project curators?
DONATE = DONATE
DONATE-TO-INATURALIST = DONATE TO INATURALIST
# Label for a button the user taps when a task is complete
DONE = DONE
# Body of the camera tip "Stay safe" for reptiles
Dont-handle-or-corner-the-animal-A-photo-from-a-safe-distance-is-still-useful-even-if-its-not = Don't handle or corner the animal. A photo from a safe distance is still useful, even if it's not perfect.
Dont-have-an-account = <0>Don't have an account? </0><1>Sign up</1>
# Body of the camera tip "Leave it where you found it" for crustaceans
Dont-pry-crabs-off-rocks-If-you-lift-a-rock-to-look-underneath-put-it-back-gently = Don't pry crabs off rocks. If you lift a rock to look underneath, put it back gently.
# Progress shown in My Observations while downloading every observation so they can be sorted
# in taxonomic order
Downloading-observations-to-sort-fetched-of-total = Downloading observations to sort: { $fetched } of { $total }
# Note under the video stabilizer's crop settings explaining how to pick the crop
Drag-two-fingers-on-the-stabilized-preview-to-set-opposite-corners = Drag two fingers on the stabilized preview to set opposite corners of the crop.
# Accessibility hint for the stabilized video preview, where two fingers mark opposite corners of the crop
Drag-two-fingers-to-set-opposite-corners-of-the-crop = Drag two fingers to set opposite corners of the crop.
Duplicate-photo-indicator = Previously uploaded photo
Duplicate-Photos = Duplicate Photos
During-app-start-no-model-found = During app start there was no computer vision model found. There will be no AI camera.
# Button for editing something
# Description of the Life List view in Explore
Each-species-with-the-date-it-was-first-observed = Each species with the date it was first observed, most recent first
# Heading of a section of camera tips about echinoderms
Echinoderms = Echinoderms
Edit = Edit
Edit-comment = Edit comment
EDIT-COMMENT = EDIT COMMENT
# Label for button that edits an identification
Edit-identification = Edit identification
# Label for interactive element that takes you to a location choosing screen
Edit-location = Edit location
EDIT-LOCATION = EDIT LOCATION
# Traditional project membership: edit curator access to hidden observation coordinates (not device GPS)
EDIT-LOCATION-PERMISSIONS = EDIT LOCATION PERMISSIONS
Edit-Observation = Edit Observation
# Accessibility label for the collapsed one-line summary of route stops, which expands them for editing
Edit-route-stops = Edit route stops
# Button on Explore results when the search can't run, opening Advanced Search to fix it
EDIT-SEARCH = EDIT SEARCH
# Accessibility label for a button opening Advanced Search to fix a search that can't run
Edit-search = Edit search
Edit-your-profile-change-your-settings = Edit your profile, change your notifications settings, and manage all other parts of your account.
# Accessibility hint for button that edits an observation's taxon
Edits-this-observations-taxon = Edits this observation's taxon
EDUCATORS = EDUCATORS
# Explore filter option for an observation's evidence of presence annotation
Egg--evidence = Egg
# Species game option for a life stage
Egg--life-stage = Egg
EMAIL = EMAIL
EMAIL-DEBUG-LOGS = EMAIL DEBUG LOGS
# Common name of the frog Espadarana prosoblepon, shown in the sample
# observation on the onboarding observation story screen
Emerald-Glass-Frog = Emerald Glass Frog
# Button that enables the camera's flash
Enable-flash = Enable flash
# Button that enables the camera to use location for suggestions
Enable-location = Enable location
Enable-location-access-to-track-your-location-in-the-background =
    Enable location access, including background access, to track your
    location and compare it to your photos.
# Button that locks the camera focus at its closest distance for close-up photos
Enable-macro-mode = Enable macro mode
# Button that subscribes the user to notifications for an observation
Enable-notifications = Enable notifications
# Placeholder text for the end location input in the Wildlife Hotspots tool
End-location = End location (e.g. Boston, MA)
# Indicates a species only occurs in a specific place
Endemic = Endemic
# TODO this and many other uses of placeables are not currently translatable
# without knowing the vowel/consonant state of the first letter of the
# placeable
Endemic-to-place = Endemic to { $place }
Enter-a-number = Enter a number
Enter-a-response = Enter a response
ERROR = ERROR
# Title for a section describing an error
Error = Error
ERROR-LOADING-DQA = ERROR LOADING IN DQA
# Title of dialog or section describing an error
Error-title = Error
ERROR-VOTING-IN-DQA = ERROR VOTING IN DQA
Error-voting-in-DQA-description = Your vote may not have been cast in the DQA. Check your internet connection and try again.
# Label in project requirements for a requirement related to Establishment
# Means, e.g. if a project only allowed observations of invasive species
Establishment = Establishment
# Header for a section describing how a taxon arrived in a given place
ESTABLISHMENT-MEANS = ESTABLISHMENT MEANS
# Onboarding observation story screen: encouragement shown above the Continue button
Even-a-photo-of-something-commonly-seen-in-your-area-can-help-science = Even a photo of something commonly seen in your area can help science!
Every-observation-needs = Every observation needs a location, date, and time to be helpful to identifiers. You can edit geoprivacy if you’re concerned about location privacy.
# Onboarding observation story screen: headline. The word "observation" is
# underlined for emphasis
Every-observation-tells-a-story = <0>Every </0><1>observation</1><0> tells a story.</0>
Every-time-a-collection-project = Every time a collection project's page is loaded, iNaturalist will perform a quick search and display all observations that match the project's requirements. It is an easy way to display a set of observations, such as for a class project, a park, or a bioblitz without making participants take the extra step of manually adding their observations to a project.
EVIDENCE = EVIDENCE
# Tips how to take good photos
Evidence-is-ok = Evidence is ok!
# Explore filter section heading
EVIDENCE-TYPE = EVIDENCE TYPE
Exact-Date = Exact Date
EXACT-DATE = EXACT DATE
except = except
# Accessibility label for the button that picks a saved search whose species are left out of this search
Exclude-species-in-a-saved-search = Exclude species in a saved search
# Button and sheet heading in Advanced Search for leaving out every species another saved search finds
EXCLUDE-SPECIES-IN-A-SAVED-SEARCH = EXCLUDE SPECIES IN A SAVED SEARCH
Exclude-taxon = Exclude
# Error when saved searches exclude each other's species in a loop, so none can be worked out. name is a saved search's name
Excluded-saved-search-excludes-itself = The saved search “{ $name }” ends up excluding its own species. Choose a different saved search to exclude.
# Error when the saved search whose species are excluded no longer exists, e.g. because it was renamed or deleted. name is the name the search refers to
Excluded-saved-search-not-found = This search excludes species in the saved search “{ $name }”, but there’s no saved search with that name. It may have been renamed or deleted. Edit the search to choose another or remove it.
# Error on Explore when offline and the search excludes species found by a saved search, which needs the internet. name is the saved search's name
Excluded-saved-search-offline = The species in the saved search “{ $name }” can’t be loaded offline, so this search can’t exclude them. Connect to the internet and try again.
# Error on Explore when the saved search whose species are excluded finds more than 10,000 species, more than can be excluded. name is the saved search's name
Excluded-saved-search-too-many-species = The saved search “{ $name }” finds more than 10,000 species, too many to exclude. Choose a narrower saved search to exclude.
# Error on Explore when the species a search excludes couldn't be loaded
Excluded-species-could-not-be-loaded = The species this search excludes couldn’t be loaded. Try again later or edit the search.
# Advanced Search row naming the saved search whose species are left out. name is the saved search's name
Excluding-species-in-saved-search = Excluding species in “{ $name }”
# Button confirming the user wants to leave onboarding sign-up
EXIT = EXIT
# Header of the sheet shown when closing an onboarding sign-up step
Exit-signup--question = Exit signup?
EXPAND-MAP = EXPAND MAP
# Onboarding carousel second screen description
Experts-help-verify-and-improve-IDs = Experts help verify and improve IDs
Explore = Explore
EXPLORE = EXPLORE
EXPLORE-HOTSPOTS = EXPLORE HOTSPOTS
# Button text for the Identifications view in Explore
EXPLORE-IDENTIFICATIONS = EXPLORE IDENTIFICATIONS
EXPLORE-IDENTIFIERS = EXPLORE IDENTIFIERS
EXPLORE-LIFE-LIST = EXPLORE LIFE LIST
EXPLORE-OBSERVATIONS = EXPLORE OBSERVATIONS
EXPLORE-OBSERVERS = EXPLORE OBSERVERS
EXPLORE-SPECIES = EXPLORE SPECIES
# Button that renders and saves the stabilized video
EXPORT = EXPORT
# Title of a camera tip about arachnids
Eyes-and-face = Eyes and face
# Title of a camera tip about mammals
Face-ears-and-markings = Face, ears, and markings
# Error title shown when a photo could not be deleted from an observation
Failed-to-delete-photo = Failed to delete photo
Failed-to-delete-sound = Failed to delete sound
Failed-to-load-game-data-Please-try-again = Failed to load game data. Please try again.
Failed-to-load-hotspot-data = Failed to load hotspot data
# Error message with log in fails
Failed-to-log-in = Failed to log in
# Option for showing a star button to fave or unfave an observation on its photo
Fave-star = Fave/unfave star
# Explore filter checkbox limiting results to observations the signed-in user has faved
Faved-by-me-observations-filter = Faved by me
# Heading for the list of users who favorited an observation
Favorites = Favorites
# Heading for the list of users who favorited an observation
FAVORITES = FAVORITES
# Explore filter option for an observation's evidence of presence annotation
Feather--evidence = Feather
# Header for featured projects
FEATURED = FEATURED
# Month of February
February = February
FEEDBACK = FEEDBACK
Feedback-Submitted = Feedback Submitted
# Species game option for an organism's sex
Female--sex = Female
Fetching-location = Fetching location...
Filter = Filter
# Accessibility label for the species game filter button when a filter is set
Filter-active = Filter active
FILTER-BY-A-PROJECT = FILTER BY A PROJECT
FILTER-BY-A-USER = FILTER BY A USER
# Heading of the species game filter sheet
Filter-by-life-stage = Filter by Life Stage
Filter-by-observed-between-dates = Filter by observations observed between two specific dates
Filter-by-observed-during-months = Filter by observations observed during specific months
Filter-by-observed-on-date = Filter by observations observed on a specific date
Filter-by-sex = Filter by Sex
Filter-by-uploaded-between-dates = Filter by observations uploaded between two specific dates
Filter-by-uploaded-on-date = Filter by observations uploaded on a specific date
Filters = Filters
# Display name for the iconic taxa category for actinopterygii
Fish = Fish
# Heading of a section of camera tips about fishes
Fishes = Fishes
# Status when an item has been flagged
Flagged = Flagged
Flash = Flash
# Label for a button that toggles between the front and back cameras
Flip-camera = Flip camera
# Title of a camera tip about plants
Flowers-fruit-or-seeds = Flowers, fruit, or seeds
# Label for a photo's lens focal length in its camera settings
Focal-length = Focal length
# Label for the distance the camera was focused at when a photo was taken
Focus-distance = Focus distance
FOLLOW = FOLLOW
# Subtitle for a screen showing the list of people a user is following
FOLLOWING-X-PEOPLE =
    { $count ->
        [one] FOLLOWING { $count } PERSON
       *[other] FOLLOWING { $count } PEOPLE
    }
# Body of the camera tip "Host plant" for insects
For-caterpillars-and-other-plant-feeders-include-a-photo-of-the-plant-theyre-on = For caterpillars and other plant-feeders, include a photo of the plant they're on.
For-most-other-projects-observations-will-automatically-be-included = For most other projects, observations that meet project requirements will automatically be included in projects.
# Body of the camera tip "No shell? Show the body!" for mollusks
For-slugs-photograph-the-right-side-where-the-breathing-hole-is = For slugs, photograph the right side, where the breathing hole is.
# Body of the camera tip "Eyes and face" for arachnids
For-spiders-try-a-head-on-shot-The-way-the-eyes-are-arranged-can-help-identify-the-family = For spiders, try a head-on shot. The way the eyes are arranged can help identify the family.
# Label for button that stops photo import from a USB drive folder
FORGET-USB-FOLDER = FORGET USB FOLDER
# Forgot password link
Forgot-Password = Forgot Password
# Onboarding welcome screen: subtitle describing iNaturalist
Free-non-profit-community-powered = Free, non-profit, community-powered.
# Display name for the iconic taxa category for fungi
Fungi = Fungi
# Explore filter option for an observation's evidence of presence annotation
Gall--evidence = Gall
GEOPRIVACY = GEOPRIVACY
Geoprivacy-status = Geoprivacy: { $status }
# Onboarding message describing one of the reasons to use iNat
Get-an-instant-ID-of-any-plant-animal-fungus = Get an instant ID of any plant, animal, or fungus
# Body of the camera tip "Spines and texture" for echinoderms
Get-close-ups-of-the-surface-Small-details-can-separate-similar-sea-stars-and-urchins = Get close-ups of the surface. Small details can separate similar sea stars and urchins.
Get-feedback-from-naturalists-and-experts-who-will-help-verify = Get feedback from naturalists and experts who will help verify and refine your identifications.
# Body of the camera tip "Face, ears, and markings" for mammals
Get-images-of-any-markings-or-patterns-and-the-ear-shape-if-you-can-Keep-your-distance = Get images of any markings or patterns, and the ear shape if you can. Keep your distance!
# Onboarding welcome screen: button that starts the introduction to iNaturalist
GET-STARTED = GET STARTED
# Body of the camera tip "Head from top and side" for amphibians
Get-the-eyes-snout-and-any-markings-in-the-shot = Get the eyes, snout, and any markings in the shot.
# Body of the camera tip "Head close-up" for fishes
Get-the-mouth-eyes-and-any-markings-on-the-head = Get the mouth, eyes, and any markings on the head.
# Preceded by the fragment, "By uploading your observation to iNaturalist, you can:"
Get-your-identification-verified-by-real-people = Get your identification verified by real people in the iNaturalist community
# Badge on an animated GIF in the photo picker
GIF-badge = ▶ GIF
# Settings text explaining camera and lens nicknames
Give-your-cameras-and-lenses-nicknames = Give your cameras and lenses nicknames of your own. Nicknames are shown everywhere the app names a camera or lens.
# Label for button that returns to the previous screen
Go-back = Go back
Google-Play-Services-Not-Installed = Google Play Services Not Installed
# Text for a button that asks the user to grant permission
GRANT-PERMISSION = GRANT PERMISSION
# Title of a screen asking for permission
Grant-Permission-title = Grant Permission
# Header for a menu of info to show on Explore grid photos
GRID-OVERLAYS = SHOW ON PHOTOS
# Legend for the crop box a person drew
Ground-truth = Ground truth
# Explore filter option for an observation's evidence of presence annotation
Hair--evidence = Hair
# Key on the Audio ID screen explaining the plus badge on a species photo
Has-a-clip-you-can-add-to-an-observation = Has a clip you can add to an observation
# Title of a camera tip about birds
Head-beak-and-body = Head, beak, and body
# Title of a camera tip about fishes
Head-close-up = Head close-up
# Title of a camera tip about amphibians
Head-from-top-and-side--amphibians = Head from top and side
# Title of a camera tip about reptiles
Head-from-top-and-side--reptiles = Head from top and side
# Screen title for the list of times Audio ID heard a species
HEARD--audio-id = HEARD
HELP = HELP
Help-create-Research-Grade-data-used-in-science-and-conservation = Help create Research Grade data used in science and conservation.
# Onboarding message describing one of the reasons to use iNat
Help-protect-species = Help protect species
Help-us-translate-the-app = Help us translate the app!
# Onboarding location permission screen: a reason to allow location access
Help-you-find-species-nearby = Help you find species nearby
# Onboarding location permission screen: a reason to allow location access
Helps-with-science-and-community = Helps with science and community
Hide = Hide
# Button on a voted camera pair that hides which camera/lens took each photo again
Hide-gear = Hide gear
# Accessibility label for the photo picker button that hides photos already saved or deleted
Hide-saved-photos = Hide saved photos
Highest = Highest
HIGHEST-RANK = HIGHEST RANK
# Title of a camera tip about insects
Host-plant = Host plant
# Label used for a stop added to a route from a wildlife hotspot
Hotspot = Hotspot
# Label for the bbox padding setting in the hotspot finder filter
Hotspot-bbox-padding-km = Search area padding (km)
# Label for the cluster radius setting in the hotspot finder filter
Hotspot-cluster-radius-km = Cluster radius (km)
# Label for the max detour candidates setting in the hotspot finder filter
Hotspot-max-detour-candidates = Max detour candidates
# Label for a route stop at a wildlife hotspot, named by the hotspot's number on the map
Hotspot-number = Hotspot { $number }
# Label for the observations per page setting in the hotspot finder filter
Hotspot-obs-per-page = Total observations to fetch
# Label for the parking time estimate setting in the hotspot finder filter
Hotspot-parking-minutes = Parking estimate (min)
# Label for the setting for how many recent addresses Wildlife Hotspots remembers
Hotspot-recent-addresses = Recent addresses to remember
# Section header for hotspot finder algorithm settings in the Explore filters modal
HOTSPOT-SETTINGS = HOTSPOT SETTINGS
# Accessibility label for a hotspot in a list
Hotspot-X-with-Y-observations =
    { $count ->
        [one] Hotspot { $number }, { $count } observation
       *[other] Hotspot { $number }, { $count } observations
    }
Hotspots = Hotspots
# Accessibility label for the wildlife hotspots explore view
Hotspots-View = Hotspots View
# Heading in the camera tips sheet above what makes a good observation
How-to-make-a-good-observation = How to make a good observation
# Tips how to take good photos
HOW-TO-MAKE-A-GOOD-OBSERVATION = HOW TO MAKE A GOOD OBSERVATION
I-agree-to-the-Terms-of-Use = <0>I agree to the Terms of Use and Privacy Policy, and I have reviewed the Community Guidelines (</0><1>required</1><0>).</0>
# Onboarding welcome screen: button that skips the introduction and opens Log In
I-ALREADY-HAVE-AN-ACCOUNT = I ALREADY HAVE AN ACCOUNT
Iconic-taxon-name = Iconic taxon name: { $iconicTaxon }
ID-Suggestions = ID Suggestions
# Identification Status
ID-Withdrawn = ID Withdrawn
IDENTIFICATION = IDENTIFICATION
# Header for a project rule requiring an observation to be identified
Identification--project-rule = Identification
# Accessibility label for a button that shows options for an identification
Identification-options = Identification options
IDENTIFICATION-TIPS = IDENTIFICATION TIPS
# Label for the Identifications view in Explore
Identifications = Identifications
# Description of the Identifications view in Explore
Identifications-people-have-added-to-observations = Identifications people have added to other people's observations
# Accessibility label for the Identifications view in Explore
Identifications-View = Identifications View
IDENTIFICATIONS-WITHOUT-NUMBER =
    { $count ->
        [one] IDENTIFICATION
       *[other] IDENTIFICATIONS
    }
Identifiers = Identifiers
# Body of the camera tip "If you can, the feet!" for amphibians
Identifiers-sometimes-count-toes-so-try-to-show-the-feet-If-that-would-disturb-the-animal-skip-it = Identifiers sometimes count toes, so try to show the feet. If that would disturb the animal, skip it!
Identifiers-View = Identifiers View
# Label for the Identify view in Explore
Identify = Identify
# Short for: Identify with AI. Label for a button that will load identifications for a given photo/sound
IDENTIFY = IDENTIFY
# Description of the Identify view in Explore
Identify-observations-one-at-a-time = Review observations that match your filters one at a time
# Title of screen asking for permission to access the camera
Identify-organisms-in-real-time-with-your-camera = Identify organisms in real time with your camera
# Onboarding slides
Identify-species-anywhere = Identify species anywhere
# Accessibility label for the Identify view in Explore
Identify-View = Identify View
# Species game button for skipping a guess, short for "I don't know"
IDK--dont-know = IDK
If-an-account-with-that-email-exists = If an account with that email exists, we've sent password reset instructions to your email.
If-the-only-reason-youre-leaving-is-to-stop-project-curators = If the only reason you're leaving is to stop project curators from viewing your hidden coordinates.
# Body of the camera tip "Flowers, fruit, or seeds" for plants
If-the-plant-has-any-get-a-close-up-Identifiers-often-need-these-to-name-the-species = If the plant has any, get a close-up. Identifiers often need these to name the species.
# Title of a camera tip about amphibians
If-you-can-the-feet = If you can, the feet!
# Body of an error alert when signing in with a third party fails (e.g. Apple, Google)
If-you-have-an-existing-account-try-sign-in-reset = If you have an existing iNat account, try signing in with your username and password, or try resetting your password using the email address associated with your account.
If-you-save-this-observation-and-upload-it-to-iNaturalist = If you save this observation and upload it to iNaturalist, other people may be able to help identify it.
If-you-want-to-collate-compare-promote = If you want to collate, compare, or promote a set of existing projects, then an Umbrella project is what you should use. For example the 2018 City Nature Challenge, which collated over 60 projects, made for a great landing page where anyone could compare and contrast each city's observations. Both Collection and Traditional projects can be used in an Umbrella project, and up to 500 projects can be collated by an Umbrella project.
If-youre-an-experienced-user-try-switching-to-Advanced-Mode = You have uploaded more than 100 observations. Try Advanced Mode for more ways to add and manage observations.
If-youre-seeing-this-error = If you're seeing this and you're online, iNat staff have already been notified. Thanks for finding a bug! If you're offline, please take a screenshot and send us an email when you're back on the Internet.
IGNORE-LOCATION = IGNORE LOCATION
# Button to stop recieving notifications about observation
Ignore-notifications = Ignore notifications
Ignoring-location = Ignoring location
Import-complete = Import complete
Import-finished-with-errors = Import finished with errors
# Button that imports a video from the photo library
IMPORT-FROM-PHOTOS = IMPORT FROM PHOTOS
# Accessibility label for the My Observations button that imports photos from a USB drive
Import-photos-from-USB = Import photos from USB
# Shows the number of observations a user is about to import
IMPORT-X-OBSERVATIONS =
    IMPORT { $count ->
        [one] 1 OBSERVATION
       *[other] { $count } OBSERVATIONS
    }
Importing-photos-to-your-library = Importing photos to your library…
# Status while a video is being imported into the video stabilizer
Importing-video = Importing video…
# Progress message shown while selected photos are copied off the device
Importing-X-photos =
    Importing { $count ->
        [one] 1 photo
       *[other] { $count } photos
    }…
# Accessibility hint for the My Observations button that imports photos from a USB drive
Imports-new-photos-from-USB = Imports new photos from the USB drive.
# Title of screen asking for permission to access location
Improve-suggestions-by-using-your-location = Improve suggestions by using your location
IMPROVE-THESE-SUGGESTIONS-BY-USING-YOUR-LOCATION = IMPROVE THESE SUGGESTIONS BY USING YOUR LOCATION
# Identification category
improving--identification = Improving
# Accessibility label for the iNaturalist logo
iNaturalist = iNaturalist
INATURALIST-ACCOUNT-SETTINGS = INATURALIST ACCOUNT SETTINGS
iNaturalist-AI-Camera = iNaturalist AI Camera
iNaturalist-Blog = iNaturalist Blog
iNaturalist-can-use-your-location-to-give-you-better-identification-suggestions = iNaturalist can use your location to give you better identification suggestions. We also use it to help you find species seen nearby. Sharing your location makes it easier to create useful data for science.
INATURALIST-COMMUNITY = INATURALIST COMMUNITY
INATURALIST-FORUM = INATURALIST FORUM
iNaturalist-has-no-ID-suggestions-for-this-photo = iNaturalist has no ID suggestions for this photo.
iNaturalist-has-no-ID-suggestions-for-this-sound = iNaturalist has no ID suggestions for this sound.
INATURALIST-HELP-PAGE = INATURALIST HELP PAGE
# Onboarding location permission screen: headline
iNaturalist-helps-you-discover-your-local-nature = iNaturalist helps you discover your local nature, wherever in the world you are!
iNaturalist-helps-you-identify = iNaturalist helps you identify the plants and animals around you while generating data for science and conservation. Get connected with a community of millions scientists and naturalists who can help you learn more about nature!
iNaturalist-identification-suggestions-are-based-on = iNaturalist's identification suggestions are based on observations and identifications made by the iNaturalist community, including { $user1 }, { $user2 }, { $user3 }, and many others.
iNaturalist-is-a-501 = iNaturalist is a 501(c)(3) non-profit in the United States of America (Tax ID/EIN 92-1296468).
iNaturalist-is-loading-ID-suggestions = iNaturalist is loading ID suggestions...
iNaturalist-is-supported-by = iNaturalist is supported by an independent, 501(c)(3) nonprofit organization based in the United States of America. The iNaturalist platform includes this app, Seek by iNaturalist, the iNaturalist website, and more.
iNaturalist-is-supported-by-our-community = iNaturalist is supported by our amazing community. From everyday naturalists who add observations and identifications, to curators who manage our taxonomy and help with moderation, to the volunteer translators who make iNaturalist more accessible to worldwide audiences, to our community-based donors, we are extraordinarily grateful to all the people in our community who make iNaturalist the platform it is.
iNaturalist-mission-is-to-connect = iNaturalist's mission is to connect people to nature and advance biodiversity science and conservation.
INATURALIST-MISSION-VISION = INATURALIST'S MISSION & VISION
INATURALIST-NETWORK = INATURALIST NETWORK
INATURALIST-SETTINGS = INATURALIST SETTINGS
# Label for the role a user plays on iNaturalist, e.g. "INATURALIST STAFF"
# or "INATURALIST CURATOR". Since the name "INATURALIST" should not be
# translated or locally it is inserted as a variable here, but it will always
# be "INATURALIST"
INATURALIST-STAFF = { $inaturalist } STAFF
INATURALIST-STORE = INATURALIST STORE
INATURALIST-TEAM = INATURALIST TEAM
iNaturalist-users-who-have-left-an-identification = iNaturalist users who have left an identification on another user's observation
iNaturalist-users-who-have-observed = iNaturalist users who have observed a particular taxon at a particular time and place
iNaturalists-apps-are-designed-and-developed-3 = iNaturalist's apps are designed, developed, and supported by the iNaturalist team: Yaron Budowski, Amanda Bullington, Tony Iwane, Johannes Klein, Patrick Leary, Joanne Lin, Scott Loarie, Abhas Misraraj, Sylvain Morin, Carrie Seltzer, Alex Shepard, Thea Skaff, Angie Ta, Ken-ichi Ueda, Kirk van Gorkom, Jason Walthall, & Jane Weeden.
iNaturalists-vision-is-a-world = iNaturalist's vision is a world where everyone can understand and sustain biodiversity through the practice of observing wild organisms and sharing information about them.
# Body of the camera tip "Whole body from the side" for fishes
Include-every-fin-and-the-tail-spread-if-you-can-For-flat-fish-like-rays-shoot-from-above-instead = Include every fin and the tail, spread if you can. For flat fish like rays, shoot from above instead.
# Body of the camera tip "Web, burrow, or surroundings" for arachnids
Include-photos-of-the-web-burrow-or-where-you-found-it = Include photos of the web, burrow, or where you found it.
Include-taxon = Include
Individual-encounters-with-organisms = Individual encounters with organisms at a particular time and location, usually with evidence
# Display name for the iconic taxa category for insecta
Insects = Insects
# Title for dialog telling the user that an Internet connection is required
Internet-Connection-Required = Internet Connection Required
Intl-number = { $val }
Introduced = Introduced
Introduced-to-place = Introduced to { $place }
# Onboarding Impact screen: title of a story about an invasive lace bug found
# in London
Invasive-lace-bug-species-spotted-in-a-new-location-by-London-bus-commuter = Invasive lace bug species spotted in a new location by London bus commuter
# Species game question; taxon is a species name
Is-this-taxon = Is this { $taxon }?
# Label for a photo's ISO sensitivity in its camera settings
ISO = ISO
# A photo's ISO sensitivity, e.g. "ISO 400"
ISO-value = ISO { $iso }
It-can-now-be-shared-for-use-in-research = It can now be shared for use in research
# Onboarding Research Grade screen: checklist item completing "Your
# observation can become Research Grade when:". Text in <1> tags is bold
it-has-a-photo-or-sound-date-and-location = <0>it has a </0><1>photo or sound</1><0>, </0><1>date</1><0>, and </0><1>location</1>
It-may-take-up-to-an-hour-to-remove-content = It may take up to an hour to completely delete all associated content
# Label for suggested list of organisms from computer vision in the Match screen new user flow
It-might-also-be = It might also be
# Label for suggested list of organisms from computer vision in the Match screen new user flow when there is no top suggestion
It-might-be-one-of-these = It might be one of these
# Onboarding Research Grade screen: checklist item completing "Your
# observation can become Research Grade when:". Text in <1> tags is bold
it-passes-iNaturalists-standards-for-good-data = <0>it passes iNaturalist's standards for </0><1>good data</1>
# Month of January
January = January
JOIN = JOIN
# Subheader under logo on sign up screen
Join-a-global-community-for-nature = Join a global community for nature
JOIN-PROJECT = JOIN PROJECT
# Asking for confirmation if the user wants to join this project
JOIN-PROJECT--question = JOIN PROJECT?
# Header for joined projects
JOINED = JOINED
# Shows date user joined iNaturalist on user profile
Joined-date = Joined: { $date }
# Subtitle for a screen showing projects a user has joined
JOINED-X-PROJECTS =
    { $count ->
        [one] JOINED { $count } PROJECT
       *[other] JOINED { $count } PROJECTS
    }
JOURNAL-POST = JOURNAL POST
JOURNAL-POSTS-WITHOUT-NUMBER =
    { $count ->
        [one] JOURNAL POST
       *[other] JOURNAL POSTS
    }
# Month of July
July = July
# Month of June
June = June
Just-make-sure-the-organism-is-wild = Just make sure the organism is wild (not a pet, zoo animal, or garden plant)
# Onboarding location permission screen: introduces a list of reassurances about how location is used
Just-so-you-know = Just so you know:
# Species game option for a life stage
Juvenile--life-stage = Juvenile
KEEP-EDITING = KEEP EDITING
Keep-in-mind-that-project-curators = Keep in mind that project curators will still be able to add your observations to their project unless you change your account settings.
# Title of a camera tip about birds
Keep-it-sharp = Keep it sharp
# Title of a camera tip about echinoderms
Keep-it-underwater = Keep it underwater
# Settings option to keep imported photos on the USB drive or SD card
Keep-on-drive = Keep on Drive
# Display name for the iconic taxa category chromista
Kelp-and-Diatoms = Kelp & Diatoms
# Unit after the nearby search radius input
km--unit = km
# Shows date user last active on iNaturalist on user profile
Last-Active-date = Last Active: { $date }
# When Audio ID last heard a species; time is already formatted
Last-heard-time = Last heard { $time }
# Latitude, longitude on a single line
Lat-Lon = { NUMBER($latitude, maximumFractionDigits: 6) }, { NUMBER($longitude, maximumFractionDigits: 6) }
# Latitude, longitude, and accuracy on a single line
Lat-Lon-Acc = Lat: { NUMBER($latitude, maximumFractionDigits: 6) }, Lon: { NUMBER($longitude, maximumFractionDigits: 6) }, Acc: { $accuracy }
# Identification category
leading--identification = Leading
# Common name of the beetle family Chrysomelidae, shown in the sample activity
# feed on the onboarding community identification screen
Leaf-Beetles = Leaf Beetles
# Explore filter option for an observation's evidence of presence annotation
Leafmine--evidence = Leafmine
Learn-from-people-who-verify-and-refine-your-identifications = Learn from people who verify and refine your identifications.
Learn-More = Learn More
LEARN-MORE-ABOUT-THIS-GROUP = LEARN MORE ABOUT THIS GROUP
LEARN-MORE-ABOUT-THIS-SPECIES = LEARN MORE ABOUT THIS SPECIES
# Label for species sort order
Least-Observed = Least Observed
LEAVE = LEAVE
# Title of a camera tip about crustaceans
Leave-it-where-you-found-it = Leave it where you found it
LEAVE-PROJECT = LEAVE PROJECT
# Asking for confirmation if the user wants to leave this project
LEAVE-PROJECT--question = LEAVE PROJECT?
LEAVE-US-A-REVIEW = LEAVE US A REVIEW!
# Traditional project leave: keep observations in project
Leave-your-observations-in-this-project = Leave your observations in this project
# Traditional project leave: keep observations but revoke hidden coordinate access
Leave-your-observations-revoke-hidden-coordinates = Leave your observations in this project but prevent curators from viewing their hidden coordinates
# Title of a camera tip about plants
Leaves = Leaves
# Accessibility hint for the Unknown choice in taxon search
Leaves-this-observation-without-a-taxon = Leaves this observation without a taxon.
# Label for the lens a photo was taken with
Lens = Lens
# Header of the sheet for renaming a lens
Lens-nickname = Lens nickname
# Heading of the onboarding sign-up email step
Lets-create-your-profile = Let’s create your profile
Lets-reset-your-password = Let’s reset your password.
Licenses = Licenses
Life-List = Life List
# Accessibility label for the Life List view in Explore
Life-List-View = Life List View
Listen-to-top-faved-sound-observations = Listen to top-faved sound observations
# Shown while Audio ID is listening but has no result yet
Listening = Listening…
# Screen title for the list of species Audio ID listens for
LISTENING-FOR = LISTENING FOR
# Explore filter option for an observation's evidence of presence annotation
Live-organism--evidence = Live organism
# Title of a dialog asking whether to download every observation, so they can be sorted in
# taxonomic order. Only shown for more than 1,000 observations
Load-all-count-observations = Load all { $count } observations?
Load-saved-filter = Load saved filter
Loading-iNaturalists-AI-Camera = Loading iNaturalist's AI Camera
# Progress of loading Explore results to sort them in taxonomic order
Loading-observations-to-sort-loaded-of-total = Loading observations to sort: { $loaded } of { $total }
# Accessibility label for the small spinner shown on a map while its results load
Loading-results = Loading results
# Loading message shown while fetching the route through a selected hotspot
Loading-route = Loading route…
# Progress of loading Explore species to sort them in taxonomic order
Loading-species-to-sort-loaded-of-total = Loading species to sort: { $loaded } of { $total }
Loads-content-that-requires-an-Internet-connection = Loads content that requires an Internet connection
# Onboarding Impact screen: title of a story about volunteers in California
# protecting migrating amphibians
Local-volunteers-form-newt-brigade-to-protect-amphibians = Local volunteers form "newt brigade" to protect amphibians migrating across a road
# Onboarding Impact screen: body of a story about volunteers in California
# protecting migrating amphibians
Local-volunteers-in-California-used-iNaturalist = Local volunteers in California used iNaturalist to coordinate protection for newts, frogs, and other amphibians migrating across a busy road.
LOCATION = LOCATION
Location = Location
Location-accuracy-is-too-imprecise = Location accuracy is too imprecise to help identifiers. Please zoom in.
# Alert title after applying tracked location to photos missing GPS data
Location-Applied = Location Applied
LOCATION-HISTORY = LOCATION HISTORY
# Explanation on the Location History screen of what background location tracking does
Location-history-explanation = When this is enabled, the app will track your location in the background at all times. This data will not leave your device. The location data will be applied to any observations which are imported with no GPS metadata. This is helpful for importing photos from a camera with no GPS module.
# Android notification text shown while location history tracks in the background
Location-history-notification-description = Recording your location for photos imported without GPS. This data stays on your device.
Location-Permission-Required = Location Permission Required
# Header for traditonal projects join flow: curator access to hidden observation coordinates (not device GPS)
LOCATION-PERMISSIONS = LOCATION PERMISSIONS
# Onboarding location permission screen: introduces a list of reasons to allow location access
Location-permissions--onboarding = Location permissions:
# Header for a project rule requiring the observer to let project curators see
# the true locations of their observations
Location-permissions--project-rule = Location permissions
LOCATION-TOO-IMPRECISE = LOCATION TOO IMPRECISE
LOG-IN = LOG IN
Log-in-to-iNaturalist = Log in to iNaturalist
LOG-IN-TO-INATURALIST = LOG IN TO INATURALIST
LOG-OUT = LOG OUT
LOG-OUT--question = LOG OUT?
# Body of the camera tip "Colors and markings" for birds
Look-for-wing-bars-eye-rings-and-patterns-on-the-breast-Similar-species-often-differ-in-just-these = Look for wing bars, eye rings, and patterns on the breast. Similar species often differ in just these spots.
# When the user searches their own observations for something they haven't observed
Looks-like-you-havent-observed-this-yet-time-to-keep-exploring =
    Looks like you haven't observed this yet.
    Time to keep exploring!
Lowest = Lowest
LOWEST-RANK = LOWEST RANK
# Display name for the iconic taxa category for mammalia
Macro-mode = Macro mode
# Species game option for an organism's sex
Male--sex = Male
Mammals = Mammals
# Project detail section heading when the current user is a member
MANAGE-MEMBERSHIP = MANAGE MEMBERSHIP
MAP = MAP
Map-Area = Map Area
# Month of March
March = March
# Button that marks the selected photos as already saved, so they get hidden by
# the hide saved photos button in the photo picker
Mark-photos-as-already-saved = Mark as Saved
# Radio button option for navigation flows in Settings
Match-Screen = Match Screen
# Identification category
maverick--identification = Maverick
# Label for a toggle that limits Explore identifications to ones disagreeing with the community taxon
Maverick-IDs-only = Maverick IDs only
Max-distance-difference-percent = Max distance difference percent
# Month of May
May = May
# Shown on the storage usage screen while folder sizes are being added up
Measuring-storage = Measuring storage…
MEDIA = MEDIA
# Header for a project rule requiring an observation to have photos or sounds
Media--project-rule = Media
# label in project requirements
Media-Type = Media Type
MEMBERS-WITHOUT-NUMBER =
    { $count ->
        [one] MEMBER
       *[other] MEMBERS
    }
Membership-in-this-project-is-by-invitation-only = Membership in this project is by invitation only. If you'd like to join, please contact one of the curators and request an invitation.
# Accessibility label for a button that opens a menu of options
Menu = Menu
# Tab on notifications showing the user's message inbox. Should be 16
# characters or fewer or it will be ellipsized.
MESSAGES--notifications = MESSAGES
# Distance between a photo's EXIF location and the tracked location history
Meters-Away = { $meters } m away
Misidentified-X-times =
    { $count ->
        [one] Misidentified { $count } time
       *[other] Misidentified { $count } times
    }
Missing-Date = Missing Date
MISSING-EVIDENCE = MISSING EVIDENCE
MISSING-INFO = MISSING INFO
# Status shown when a photo has neither an EXIF location nor a nearby tracked location
Missing-photo-and-tracked-location = Missing photo and tracked location
# Status shown when a photo has no EXIF location but a tracked location is available
Missing-photo-location = Missing photo location
# Display name for the iconic taxa category for mollusca
Mollusks = Mollusks
# Explore filter option for an observation's evidence of presence annotation
Molt--evidence = Molt
Monthly-Donor = Monthly Donor
Months = Months
MONTHS = MONTHS
# Label for section of ObsDetails with information about observation projects, DQA, etc.
More = More
More-info = More info
# Onboarding Impact screen: shown below the headline. Text in <1> tags is bold
More-than-8000-scientific-studies-have-relied-on-iNaturalist = <1>8,000+ scientific studies</1><0> have relied on iNaturalist observations!</0>
# Label for life list sort order: species with the most observations on iNaturalist first
Most-Common = Most Common
Most-faved = Most faved
# Label for observers sort order, this option is selected by default
Most-Observations-Default = Most Observations (Default)
# Label for species sort order, this option is selected by default
Most-Observed-Default = Most Observed (Default)
# Accessibility label for the thumbnail of the last photo taken in the camera
Most-recent-photo = Most recent photo
# Label for observers sort order
Most-Species = Most Species
# Onboarding Impact screen: title of a story about a moth rediscovered in New Zealand
Moth-presumed-extinct-for-decades-rediscovered-by-tourist = Moth presumed extinct for decades rediscovered by tourist
must-be-captive-cultivated = must be captive / cultivated
must-be-georeferenced = must be georeferenced
must-be-identified = must be identified
must-be-in-taxon = must be in taxon { $name }
must-be-observed-in-place = must be observed in { $placeName }
must-be-on-list = must be on list
# Header for a project rule requiring an observation's taxon to be on the
# project's list of taxa
Must-be-on-Project-List--project-rule = Must be on Project List
must-be-verifiable = must be verifiable
must-be-wild = must be wild
must-have-a-photo = must have a photo
must-have-a-sound = must have a sound
must-have-media = must have media
must-have-observation-field-x-filled-out = must have observation field "{ $name }" filled out
# Title for section in Notifications showing notifications about observations
# created by the viewer. Should be 16 characters or fewer or it will be ellipsized.
MY-CONTENT--notifications = MY CONTENT
# Label for a menu item and screen title showing identifications the user
# made that are outliers, disagreeing with the community taxon
My-Observations = My Observations
# Label for the bottom tab that shows your observations. Feel free to be
# flexible in translating this to keep it as short as possible. "My
# Observations" would be our preference in English, but it won't really fit,
# so we went with "Me". You have about ~7-20 characters before it gets cut
# off on the smallest screen sizes.
My-Observations--bottom-tab = Me
# Name of a saved Explore search, added for each new user, of every species they've observed
My-species = My species
Native = Native
Native-to-place = Native to { $place }
Navigates-to-AI-camera = Navigates to AI camera
# Accessibility hint for the add-observation option that opens Audio ID
Navigates-to-Audio-ID = Navigates to Audio ID
Navigates-to-bulk-importer = Navigates to bulk importer
Navigates-to-camera = Navigates to camera
Navigates-to-explore = Navigates to explore
# Accessibility hint for a journal post in a list of journal posts
Navigates-to-journal-post = Navigates to journal post
Navigates-to-log-in-screen = Navigates to log in screen
# Accessibility hint for the main menu bottom tab
Navigates-to-main-menu = Navigates to main menu.
Navigates-to-notifications = Navigates to notifications
Navigates-to-observation-details = Navigates to observation details screen
Navigates-to-observation-edit-screen = Navigate to observation edit screen
Navigates-to-photo-importer = Navigates to photo importer
Navigates-to-previous-screen = Navigates to previous screen
Navigates-to-project-details = Navigates to project details
Navigates-to-sound-recorder = Navigates to sound recorder
Navigates-to-suggest-identification = Navigates to suggest identification
Navigates-to-taxon-details = Navigates to taxon details
Navigates-to-user-profile = Navigates to user profile
# Label for button that takes you to your observations
Navigates-to-your-observations = Navigates to your observations
# Header or button label for content that is near the user's current location
NEARBY = NEARBY
# Header or button label for content that is near the user's current location
Nearby = Nearby
# Setting for Explore nearby search distance
Nearby-search-radius = Nearby search radius
# Quality grade indicating observation still needs more identifications
Needs-ID--quality-grade = Needs ID
# Label for the duckling badge shown next to recently joined users
New-community-member = New community member
# Duckling symbol shown next to recently joined users
New-community-member-duckling = 🐥
# Explanation shown when tapping the new community member duckling badge
New-community-member-explanation = This person joined iNaturalist within the last 30 days. Welcome them to the community!
# Heading when creating a new observation
New-Observation = New Observation
# Onboarding Impact screen: title of a story about a new mantis species found in
# Australia
New-praying-mantis-species-discovered-by-woman-walking-in-her-neighborhood = New praying mantis species discovered by woman walking in her neighborhood
# Country name, shown as the location of a story on the onboarding Impact screen
New-Zealand = New Zealand
NEXT = NEXT
# Label for a button that advances to the next item
Next = Next
# Accessibility label for a button that shows the next day in location history
Next-day = Next day
Next-observation = Next observation
# Accessibility label for a button that goes to the next slide on onboarding cards
Next-slide = Next slide
# Onboarding community identification screen: a sample comment someone left on
# the user's observation, complimenting the photo
Nice-shot = Nice shot!
# Description in the sheet for renaming a camera or lens
Nickname-for-X-leave-empty-to-use-its-own-name = Nickname for { $name }. Leave empty to use its own name.
# As a categorical answer to the question presented on joining traditional projects: Do you want private coordinates be shared?
No = No
NO = NO
# Error message when no camera can be found
No-Camera-Available = No Camera Available
# Shown when a list or view has no matching results
# Shown in Audio ID history when a species has no saved clips
No-clips-saved-yet = No clips saved yet.
No-crop-log-entries-yet = No crop log entries yet
# Alert dialog title when attempting to send email but no email is installed
No-email-app-installed = No email app installed
No-email-app-installed-body = If you have another way of sending email, the address is { $address }
No-Location = No Location
# Empty state shown when no background location points have been recorded
No-location-points-recorded-yet = No location points recorded yet
No-location-was-recorded-for-this-clip = No location was recorded for this clip.
No-matching-camera-pairs = No matching pairs among photos with camera info saved on this device.
No-Media = No Media
# As in a machine learning model that powers automated suggestions
No-model-found = No model found
# Shown on the tunable parameters settings screen when no parameter matches the search
No-parameters-match-search = No parameters match this search.
No-photos-with-location-data-yet = No photos with location data yet
No-projects-match-that-search = No projects match that search
No-results-found = No results found
# Used for explore screen when search params lead to a search with no data
No-results-found-for-that-search = No results found for that search.
No-results-found-try-different-search = No results found. Try a different search or adjust your filters.
# license code
no-rights-reserved-cc0 = no rights reserved (CC0)
No-saved-filters-yet = No saved filters yet.
# Title of a camera tip about mollusks
No-shell-Show-the-body = No shell? Show the body!
No-similar-species-found-to-compare-against = No similar species found to compare against.
No-tracked-location-nearby = No tracked location nearby
No-Unuploaded-Observations = No Unuploaded Observations
# Displayed in place of positional accuracy when that value is missing
none--accuracy = none
# Option when selecting taxonomic ranks that indicates no rank was selected
NONE--ranks = NONE
# Error message title when not enough storage space on device, e.g. when the
# disk is full and you try to save a photo
# Evidence type filter option for observations without an Evidence of Presence annotation
Not-annotated--evidence = Not annotated
# Button in explore filters to search for species or observations NOT by the signed in user
NOT-BY-ME = NOT BY ME
Not-enough-photos-found-for-this-species = Not enough photos found for this species.
Not-enough-photos-found-for-this-species-pair = Not enough photos found for this species pair.
Not-enough-sounds-found-for-this-species = Not enough sounds found for this species.
Not-enough-sounds-found-for-this-species-pair = Not enough sounds found for this species pair.
Not-enough-space-left-on-device = Not enough space left on device
# Error message description when not enough storage space on device, e.g. when
# the disk is full and you try to save a photo
Not-enough-space-left-on-device-try-again = There is not enough storage space left on your device to do that. Please free up some space and try again.
# Tips how to take good photos
not-pets-garden-plants-or-zoo-animals-only-things-living-freely = not pets, garden plants, or zoo animals — only things living freely on their own.
# Header for observation description on observation detail
NOTES = NOTES
# Label for section in ObsDetails with notes/description of observation
Notes = Notes
# Shown on Audio ID before any species has been heard
Nothing-heard-yet = Nothing yet.
NOTIFICATIONS = NOTIFICATIONS
# Label for the bottom tab that shows notifications. Feel free to be flexible
# in translating this to keep it as short as possible. "Notifications" would
# be our preference in English, but it won't really fit, so we went
# with "Activity". You have about ~7-20 characters before it gets cut off on
# the smallest screen sizes.
Notifications--bottom-tab = Activity
# notification when someone adds a comment to your observation
notifications-user-added-comment-to-observation-by-you = <0>{ $userName }</0> added a comment to an observation by you
# notification when someone adds an identification to your observation
notifications-user-added-identification-to-observation-by-you = <0>{ $userName }</0> added an identification to an observation by you
# notification when someone adds a comment to an observation by someone else
notifications-user1-added-comment-to-observation-by-user2 = <0>{ $user1 }</0> added a comment to an observation by { $user2 }
# notification when someone adds an identification to an observation by
# someone else
notifications-user1-added-identification-to-observation-by-user2 = <0>{ $user1 }</0> added an identification to an observation by { $user2 }
# Month of November
November = November
# Option for showing how many people faved an observation on its photo
Number-of-favorites = Number of favorites
Obervations-must-be-manually-added = Observations must be manually added to a traditional project, either during the upload stage or after the observation has been shared to iNaturalist. A user must also join a traditional project in order to add their observations to it.
# Short link label for an example observation, e.g. "Obs 2"
Obs-X--short = Obs { $number }
Obscured = Obscured
Observation = Observation
Observation-Attribution = Observation: © { $userName } · { $restrictions }
Observation-Copyright = Observation Copyright: © { $userName } · { $restrictions }
# Heading on an Audio ID clip's page above the observation made from it
Observation-from-this-clip = Observation from this clip
Observation-has-no-photos-and-no-sounds = This observation has no photos and no sounds.
# Displayed when user views an obscured location on the ObsDetail map screen
Observation-location-obscured-randomized-point = This observation’s location is obscured. You are seeing a randomized point within the obscuration polygon.
# Displayed when user views an obscured location of their own observation
Observation-location-obscured-you-can-see-your-own = This observation’s location is obscured. You can always see the location of your own observations.
# Displayed when user views an obscured location of someone else's observation
# when they have permission to view the coordinates
Observation-location-obscured-you-have-permission = This observation’s location is obscured. You have permission to see this location.
# Subtitle on Add to Projects membership rule row (on_list?)
Observation-must-exactly-match = Observation must exactly match one of the taxa on the project's list. Please check the project page on the iNaturalist website for details.
# Label for a menu that shows various actions you can take for an observation
Observation-options = Observation options
# Storage category: resized photos attached to observations
Observation-photos--storage = Observation photos
Observation-photos--storage-description = Photos in your observations on this device
# Storage category: sound recordings attached to observations
Observation-sounds--storage = Observation sounds
Observation-sounds--storage-description = Sound recordings in your observations
OBSERVATION-WAS-DELETED = OBSERVATION WAS DELETED
Observation-with-no-evidence = Observation with no evidence
Observations = Observations
# Description for observations sort order
Observations-added-least-recently-appear-first = Observations added least recently appear first
# Description for observations sort order
Observations-added-recently-appear-first = Observations added recently appear first
# Description for the taxonomic observations sort order
Observations-are-grouped-by-species-then-genus-family-and-so-on = Observations are grouped by species, then by genus, family, and so on
Observations-need-location-date--warning = iNaturalist observations need a location and date to be useful to scientists. Please check observations with this icon before uploading.
Observations-View = Observations View
# Description for observations sort order
Observations-with-the-most-faves-appear-first = Observations with the most faves appear first
# Description for observations sort order
Observations-with-the-most-recent-date-appear-first = Observations with the most recent date appear first
# Sort option description: photos taken closest to the subject first
Observations-with-the-nearest-subject-appear-first = Observations with the nearest subject appear first
# Description for observations sort order
Observations-with-the-oldest-date-appear-first = Observations with the oldest date appear first
# Might be used when the number is represented using an image or other
# element, not text
OBSERVATIONS-WITHOUT-NUMBER =
    { $count ->
        [one] OBSERVATION
       *[other] OBSERVATIONS
    }
# Text for a button prompting the user to grant access to the camera
OBSERVE-ORGANISMS = OBSERVE ORGANISMS
# This label is used in ObsDetails to describe the observation time
OBSERVED-AT--label = OBSERVED AT
# This label is used in ObsDetails to describe the observation location
OBSERVED-IN--label = OBSERVED IN
observer-must-allow-project-curators-to-view-coordinates = observer must allow project curators to view coordinates
Observers = Observers
# Section in Explore that shows people who added observations given a set of search filters
Observers-View = Observers View
# Description of an observers sort order
Observers-with-the-most-observations-appear-first = Observers with the most observations appear first
# Description of an observers sort order
Observers-with-the-most-species-appear-first = Observers with the most species appear first
# Month of October
October = October
# Onboarding observation story screen: checklist item completing "An
# observation is:". Text in tags is bold
of-one-living-thing = <0>of </0><1>one living thing</1>
Offline-DQA-description = The DQA may not be accurate. Check your internet connection and try again.
# Shown above Explore results when offline. timeAgo is a short relative time, e.g. 3h or 2d.
# Tapping it tries to load the latest results.
Offline-showing-results-from-time-ago = Offline: showing results from { $timeAgo } ago. Tap to try again.
Offline-suggestions-may-differ-from-online = Offline suggestions may differ from online suggestions, and taxon images and common names may not load.
# Generic confirmation, e.g. button on a warning alert
OK = OK
# A hotspot that needs no detour from the planned route
On-route = On route
# Explanation on observation details for an observation with needs ID quality grade
Once-enough-people-agree-on-the-identification = Once enough people agree on the identification, this observation can become research grade.
Once-you-create-and-upload-observations = Once you create & upload observations, other members of our community can add identifications to help your observations reach research grade.
One-or-more-projects-still-need-required-info = One or more projects still need required info. Leave and only the completed ones will be saved.
# Adjective, as in geoprivacy
Open = Open
OPEN-EMAIL = OPEN EMAIL
# Accessibility label for the species game filter button
Open-filter = Open filter
Open-menu = Open menu.
# Accessibility label for the button on a hotspot card that opens the route through it in Google Maps
Open-route-in-Google-Maps = Open route in Google Maps
# Text for a button that opens the operating system Settings app
OPEN-SETTINGS = OPEN SETTINGS
# Accessibility hint for the link to the species Audio ID listens for
Opens-a-searchable-list-of-the-species-it-listens-for = Opens a searchable list of the species it listens for.
# Accessibility hint for a button that opens a form for adding a comment
Opens-add-comment-form = Opens add comment form.
# Accessibility hint for button that opens the AI camera
Opens-AI-camera = Opens AI camera.
# Accessibility hint for a button that opens a form for editing a comment
Opens-edit-comment-form = Opens edit comment form.
# Accessibility hint for the button in the Explore header that picks what Explore shows
Opens-explore-view-options = Opens Explore view options.
Opens-location-permission-prompt = Opens location permission prompt
# Accessibility hint for a message in the inbox
Opens-message-on-iNaturalist-website = Opens the message on the iNaturalist website.
# Accessibility hint for search button in Explore header that navigates to the search interface
Opens-search-interface = Opens search interface.
Opens-the-BirdNET-website = Opens the BirdNET website.
Opens-the-clips-details = Opens the clip's details.
# Accessibility hint for an Audio ID species row
Opens-the-history-of-when-this-species-was-heard = Opens the history of when this species was heard.
# Accessibility hint for a species photo that opens its species page
Opens-the-species-page = Opens the species page.
# Accessibility hint for the camera tips button
Opens-tips-for-taking-good-photos = Opens tips for taking good photos.
Opens-top-faved-sound-observations-in-Explore = Opens top-faved sound observations in Explore.
Opens-your-saved-clips = Opens your saved clips.
# Connector placed between any number of alternative project rule sentences, e.g. "must be observed in Germany or must be observed in France"
or--project-rule = or
OR-SIGN-IN-WITH = OR SIGN IN WITH
Or-you-can-try-to-get-a-clearer-photo-by-zooming-in-getting-closer = Or, you can try to get a clearer photo by zooming in, getting closer, or trying a different angle.
# Picker prompt on observation edit
Organism-is-captive = Organism is captive
Organisms-that-are-identified-to-species = Organisms that are identified to species rank or below
# Label above the original video, playing beside the stabilized one
Original--video-stabilizer = Original
# Accessibility label for the original and stabilized videos playing side by side
Original-and-stabilized-videos = Original and stabilized videos
# Display name for the iconic taxa category for other: anything that doesn't fit into another category
Other = Other
# Storage category: everything that doesn't fit another category
Other--storage = Other
Other--storage-description = Everything else the app keeps
# Display name for the iconic taxa category for animalia: anything that is an animal, but doesn't fit into a tighter category
Other-Animals = Other Animals
OTHER-DATA = OTHER DATA
OTHER-SUGGESTIONS = OTHER SUGGESTIONS
# Tab on notifications showing notifications about content created by others.
# Should be 16 characters or fewer or it will be ellipsized.
OTHERS--notifications = OTHERS
# Onboarding community identification screen: explains the sample activity feed below it
Our-global-community-works-together-to-help-identify-the-species-youre-looking-at = Our global community works together to help identify the species you're looking at.
Overwrite-saved-filter = Overwrite saved filter
PASSWORD = PASSWORD
# Accessibility label for a button that pauses audio
Pause--audio = Pause
Pauses-the-sound = Pauses the sound.
# Title showing user profile details about who a user follows and is following
PEOPLE--title = PEOPLE
# Percent sign shown after a number input
Percent-sign = %
# Header for a project rule requiring an observation to have a photo
Photo--project-rule = Photo
Photo-importer = Photo importer
PHOTO-LICENSING = PHOTO LICENSING
# Legend label for the marker showing a photo's EXIF location
Photo-location = Photo location
# Under a voted camera pair, the camera/lens that took one of the photos, e.g. "Photo 1: Pixel 8 + Main"
Photo-X-gear = Photo { $number }: { $gear }
# Button to vote that one of two compared photos is better, e.g. "1 is better"
Photo-X-is-better = { $number } is better
# Under two swipeable photos being compared, e.g. "Photo 1 of 2 — swipe to compare"
Photo-X-of-Y-swipe-to-compare = Photo { $number } of { $total } — swipe to compare
# Body of the camera tip "Back of the animal" for amphibians
Photograph-it-from-above-to-show-its-pattern-and-skin-texture = Photograph it from above to show its pattern and skin texture.
# Body of the camera tip "Keep it underwater" for echinoderms
Photograph-it-in-place-Dont-lift-it-out-of-the-water-or-pry-it-off-rocks = Photograph it in place. Don't lift it out of the water or pry it off rocks.
# Body of the camera tip "Body parts and colors" for mollusks
Photograph-tentacles-gills-and-the-foot-Their-colors-matter-for-sea-slugs-squid-and-more = Photograph tentacles, gills, and the foot. Their colors matter for sea slugs, squid, and more.
# Body of the camera tip "Top view" for arachnids
Photograph-the-body-from-above-showing-the-abdomen-and-leg-markings = Photograph the body from above, showing the abdomen and leg markings.
# Body of the camera tip "Underside" for fungi
Photograph-the-gills-pores-or-teeth-under-the-cap-Most-mushrooms-cant-be-identified-without-this = Photograph the gills, pores, or teeth under the cap. Most mushrooms can't be identified without this view.
# Body of the camera tip "Leaves" for plants
Photograph-the-top-and-underside-of-a-leaf-and-where-the-leaves-attach-to-the-stem = Photograph the top and underside of a leaf, and where the leaves attach to the stem.
# Body of the camera tip "Shell from several angles" for mollusks
Photograph-the-top-the-side-and-the-opening-or-hinge-For-chitons-show-the-plates-and-the-band = Photograph the top, the side, and the opening or hinge. For chitons, show the plates and the band around them.
# Body of the camera tip "Back and full body" for reptiles
Photograph-the-whole-animal-from-above-so-its-colors-and-pattern-show = Photograph the whole animal from above so its colors and pattern show.
# Body of the camera tip "Top view" for crustaceans
Photograph-the-whole-body-from-above = Photograph the whole body from above.
Photos = Photos
Photos-you-take-will-appear-here = Photos you take will appear here
# Settings option: the green observation button opens the photo picker
Pick-photos = Pick photos
# Display name for the iconic taxa category for plantae
Plants = Plants
# Button that plays the stabilized video
PLAY = PLAY
# Accessibility label for a button that plays audio
Play--audio = Play
Play-species-identification-game = Play species identification game
Plays-the-clip = Plays the clip.
Plays-the-sound = Plays the sound.
Plays-the-trimmed-clip-from-the-playhead = Plays the trimmed clip from the playhead.
# Title of screen asking for permission to access the camera when access was denied
Please-allow-Camera-Access = Please allow Camera Access
# Title of screen asking for permission to access location when access was denied
Please-allow-Location-Access = Please allow Location Access
# Title of screen asking for permission to access the microphone when access was denied
Please-allow-Microphone-Access = Please allow Microphone Access
Please-allow-Photo-Library-Access = Please allow Photo Library Access
Please-choose-a-different-password = Please choose a different password.
# Error below the email field on sign-up when the address isn't in a valid email format
Please-enter-a-valid-email-address = Please enter a valid email address.
# Title of a screen asking for permission when permission has been denied
Please-Grant-Permission = Please Grant Permission
PLEASE-LOG-IN = PLEASE LOG IN
Please-log-in = Please log in
Please-log-in-again = Please log in again. We occasionally need to refresh your session to clear cached data and make sure the app is working its best.
Please-make-sure-your-password-is-at-least-6-characters = Please make sure your password is at least 6 characters.
Please-try-again-when-you-are-connected-to-the-internet = Please try again when you are connected to the Internet.
Please-try-again-when-you-are-online = Please try again when you are online!
Point-the-camera-at-an-animal-plant-or-fungus = Point the camera at an animal, plant, or fungus
POTENTIAL-DISAGREEMENT = POTENTIAL DISAGREEMENT
Potential-disagreement-description = <0>Is the evidence enough to confirm this is </0><1></1><0>?<0>
Potential-disagreement-disagree = <0>No, but this is a member of </0><1></1>
Potential-disagreement-unsure = <0>I don't know but I am sure this is </0><1></1>
Press-and-hold-to-view-more-options = Press and hold to view more options
# Section header above the automatically updated preview of the stabilized video
PREVIEW--video-stabilizer = PREVIEW
# Accessibility label for a button that shows the previous day in location history
Previous-day = Previous day
Previous-observation = Previous observation
# Accessibility label for a button that goes to the previous slide on onboarding cards
Previous-slide = Previous slide
PRIVACY-POLICY = PRIVACY POLICY
Privacy-Policy = Privacy Policy
Private = Private
# Accessibility label for the Audio ID clip graph of how likely the species is heard over time
Probability-over-time-peaking-at-X-percent = Probability over time, peaking at { $percent }%
# As in an iNat project, a collection of observations or observation search filters
PROJECT = PROJECT
# Heading for administrators on the project detail page
PROJECT-ADMINS = PROJECT ADMINS
Project-Members-Only = Project Members Only
PROJECT-REQUIREMENTS = PROJECT REQUIREMENTS
# Heading for the rules section on the project detail page
PROJECT-RULES = PROJECT RULES
project-start-time-datetime = Start time: { $datetime }
# As in iNat project, collections of observations or observation search filters
PROJECTS = PROJECTS
# As in iNat projects, collections of observations or observation search filters
Projects = Projects
PROJECTS-X = PROJECTS ({ $projectCount })
# Display name for the iconic taxa category for protozoa
Protozoans = Protozoans
# Accessibility label for pull-to-refresh on MyObservations list and grid view
Pull-to-refresh-and-sync-observations = Pull to refresh and sync observations
# Accessibility label for pull-to-refresh on Notifications list
Pull-to-refresh-notifications = Pull to refresh notifications
# Accessibility label for pull-to-refresh on the Explore species list
Pull-to-refresh-species = Pull to refresh species
# Onboarding location permission screen: a reason to allow location access
Quality-data-and-good-identifications = Quality data and good identifications
# label in project requirements
Quality-Grade = Quality Grade
QUALITY-GRADE = QUALITY GRADE
# Screen reader label for the Casual quality grade label
Quality-Grade-Casual--label = Quality Grade: Casual
# Screen reader label for the Needs ID quality grade label
Quality-Grade-Needs-ID--label = Quality Grade: Needs ID
# Screen reader label for the Research quality grade label
Quality-Grade-Research--label = Quality Grade: Research
Ranks-CLASS = CLASS
Ranks-Class = Class
Ranks-Complex = Complex
Ranks-COMPLEX = COMPLEX
Ranks-EPIFAMILY = EPIFAMILY
Ranks-Epifamily = Epifamily
Ranks-Family = Family
Ranks-FAMILY = FAMILY
Ranks-FORM = FORM
Ranks-Form = Form
Ranks-Genus = Genus
Ranks-GENUS = GENUS
Ranks-Genushybrid = Genushybrid
Ranks-GENUSHYBRID = GENUSHYBRID
Ranks-Hybrid = Hybrid
Ranks-HYBRID = HYBRID
Ranks-INFRACLASS = INFRACLASS
Ranks-Infraclass = Infraclass
Ranks-INFRAHYBRID = INFRAHYBRID
Ranks-Infrahybrid = Infrahybrid
Ranks-INFRAORDER = INFRAORDER
Ranks-Infraorder = Infraorder
Ranks-Kingdom = Kingdom
Ranks-KINGDOM = KINGDOM
Ranks-ORDER = ORDER
Ranks-Order = Order
Ranks-PARVORDER = PARVORDER
Ranks-Parvorder = Parvorder
Ranks-PHYLUM = PHYLUM
Ranks-Phylum = Phylum
Ranks-SECTION = SECTION
Ranks-Section = Section
Ranks-SPECIES = SPECIES
Ranks-Species = Species
Ranks-Statefmatter = State of matter
Ranks-STATEOFMATTER = STATE OF MATTER
Ranks-SUBCLASS = SUBCLASS
Ranks-Subclass = Subclass
Ranks-SUBFAMILY = SUBFAMILY
Ranks-Subfamily = Subfamily
Ranks-Subgenus = Subgenus
Ranks-SUBGENUS = SUBGENUS
Ranks-Subkingdom = Subkingdom
Ranks-Suborder = Suborder
Ranks-SUBORDER = SUBORDER
Ranks-Subphylum = Subphylum
Ranks-SUBPHYLUM = SUBPHYLUM
Ranks-SUBSECTION = SUBSECTION
Ranks-Subsection = Subsection
Ranks-SUBSPECIES = SUBSPECIES
Ranks-Subspecies = Subspecies
Ranks-SUBTERCLASS = SUBTERCLASS
Ranks-Subterclass = Subterclass
Ranks-Subtribe = Subtribe
Ranks-SUBTRIBE = SUBTRIBE
Ranks-Superclass = Superclass
Ranks-SUPERCLASS = SUPERCLASS
Ranks-SUPERFAMILY = SUPERFAMILY
Ranks-Superfamily = Superfamily
Ranks-SUPERORDER = SUPERORDER
Ranks-Superorder = Superorder
Ranks-Supertribe = Supertribe
Ranks-SUPERTRIBE = SUPERTRIBE
Ranks-TRIBE = TRIBE
Ranks-Tribe = Tribe
Ranks-Variety = Variety
Ranks-VARIETY = VARIETY
Ranks-Zoosection = Zoosection
Ranks-ZOOSECTION = ZOOSECTION
Ranks-ZOOSUBSECTION = ZOOSUBSECTION
Ranks-Zoosubsection = Zoosubsection
# Label for life list sort order: species with the fewest observations on iNaturalist first
Rarest = Rarest
Read-more-on-Wikipedia = Read more on Wikipedia
# Onboarding community identification screen: headline. The word "identify" is
# underlined for emphasis
Real-people-will-identify-your-observation = <0>Real people will </0><1>identify</1><0> your observation.</0>
# Help text for the button that opens the sound recorder
Record-a-sound = Record a sound
# Title of screen asking for permission to access the microphone
Record-animal-sounds = Record animal sounds
# Heading for the sound recorder
RECORD-NEW-SOUND = RECORD NEW SOUND
# Text for a button prompting the user to grant access to the microphone
RECORD-SOUND = RECORD SOUND
# Imperative verb for recording a sound
Record-verb = Record
# Status while recording a sound
Recording-sound = Recording sound
Recording-stopped-Tap-to-play-the-current-recording = Recording stopped. Tap to play the current recording.
REDO-SEARCH-IN-MAP-AREA = REDO SEARCH IN MAP AREA
# Label for a button that removes a vote of agreement
Remove-agreement = Remove agreement
# Traditional project leave: remove all observations from project, showing a count of how many obs will be removed
Remove-all-your-observations-from-this-project-X = Remove all your observations from this project ({ $count })
# Label for a button that removes a vote of disagreement
Remove-disagreement = Remove disagreement
# Label for a button that removes a favorite/fave from an observation
Remove-favorite = Remove favorite
# Label for button that removes an identification
Remove-identification = Remove identification
Remove-Photos = Remove Photos
Remove-project-filter = Remove project filter
# Accessibility label for a button that removes an intermediate stop from a multi-stop route
Remove-stop = Remove stop
Remove-taxon-filter = Remove taxon filter
Remove-this-crop-from-the-log = Remove this crop from the log?
Remove-user-filter = Remove user filter
# Label for button that removes an observation's taxon
Removes-this-observations-taxon = Removes this observation's taxon
# Hint for a button that removes a vote of agreement
Removes-your-vote-of-agreement = Removes your vote of agreement
# Hint for a button that removes a vote of disagreement
Removes-your-vote-of-disagreement = Removes your vote of disagreement
# Accessibility hint for a camera or lens that can be renamed
Renames-this-camera-or-lens = Renames this camera or lens.
# Progress while writing the stabilized video
Rendering-video-x-percent = Rendering… { $percent }%
# Accessibility label for the drag handle used to reorder a stop on a multi-stop route
Reorder-stop = Reorder stop
# Display name for the iconic taxa category for reptilia
Reptiles = Reptiles
Required = Required
# Quality grade indicating observation is accurate and complete enough to
# share outside of iNat
Research-Grade--quality-grade = Research Grade
RESEARCH-GRADE--quality-grade = RESEARCH GRADE
# Onboarding Research Grade screen: shown above the Continue button. Text in
# <1> tags is bold
Research-Grade-observations-can-more-easily-be-used-to = <0>Research Grade observations can more easily be used to </0><1>make new discoveries</1><0> and </0><1>protect nature.</1>
# Button that resets all tunable parameters to their defaults
RESET-ALL-TO-DEFAULTS = RESET ALL TO DEFAULTS
# Reset password button
RESET-PASSWORD = RESET PASSWORD
# Label for a button that resets a sound recording
RESET-RECORDING = RESET RECORDING
RESET-SEARCH = RESET SEARCH
# Header of a popup confirming that the user wants to reset a sound
# recording
RESET-SOUND-header = RESET SOUND?
Reset-verb = Reset
# Button that undoes the video stabilizer's zoom and crop position
RESET-ZOOM = RESET ZOOM
RESTART-APP = RESTART APP
# Label for button that restores a withdrawn identification
Restore = Restore
Reveal = Reveal
# Button on a voted camera pair that shows which camera/lens took each photo
Reveal-gear = Reveal gear
REVIEW-INATURALIST = REVIEW INATURALIST
# Label for a button that marks an observation as reviewed
Reviewed = Reviewed
REVIEWED = REVIEWED
Reviewed-observations-only = Reviewed observations only
# Accessibility label for tagging an Audio ID result as correct
Right--correct = Right
# Accessibility label for a button in the photo viewer that turns the photo a
# quarter turn counterclockwise
Rotate-photo = Rotate photo
# Number of stops on a route, shown after the start and end in the collapsed route summary
Route-stop-count =
    { $count ->
        [one] { $count } stop
       *[other] { $count } stops
    }
# Label for the satellite map type
Satellite--map-type = Satellite
# Label for a button that persists something
SAVE = SAVE
SAVE-ALL = SAVE ALL
# Button that saves all observations in a batch of multiple observations
Save-all-observations = Save all observations
SAVE-CHANGES = SAVE CHANGES
# Accessibility label for a button that crops the photo to the part inside the frame
Save-crop = Save crop
SAVE-CROP = SAVE CROP
Save-current-filters = Save current filters
SAVE-FOR-LATER = SAVE FOR LATER
# Audio ID button that keeps the last 15 seconds of sound as a clip, whether or not anything was identified in it
SAVE-LAST-15-SECONDS = SAVE LAST 15 SECONDS
SAVE-LOCATION = SAVE LOCATION
# Button that saves the stabilized video to the photo library
SAVE-TO-PHOTOS = SAVE TO PHOTOS
# Title of an Audio ID clip the user saved by hand, which has no identification
Saved-clip = Saved clip
# Heading of the list of Audio ID clips the user saved by hand
Saved-clips = Saved clips
# Audio ID row that opens the clips the user saved by hand, with how many there are
Saved-clips-X = Saved clips ({ $count })
Saved-filter-already-exists-description = You already have a saved filter with this name. Choose a different name.
Saved-filter-already-exists-title = Name already in use
Saved-filter-name-placeholder = e.g. Nearby birds
Saved-Observation = Saved observation, in queue to upload
# Heading of the saved searches section on the advanced search screen
SAVED-SEARCHES = SAVED SEARCHES
# Alert after the stabilized video was saved to the photo library
Saved-to-Photos = Saved to Photos
Saved-X-of-Y = Saved { $saved } of { $total }.
Saved-X-of-Y-free-up-space-to-continue = Saved { $saved } of { $total }. Free up space on this device to continue.
Saved-X-of-Y-removing-them-from-the-device = Saved { $saved } of { $total }. Removing them from the device…
Saved-X-photos-to-your-library =
    { $count ->
        [one] Saved { $count } photo to your library.
       *[other] Saved { $count } photos to your library.
    }
Saved-X-photos-to-your-library-and-cleared-Y =
    { $count ->
        [one] Saved { $count } photo to your library and cleared { $deleted } from the device.
       *[other] Saved { $count } photos to your library and cleared { $deleted } from the device.
    }
Saves-the-last-15-seconds-heard-as-a-clip = Saves the last 15 seconds heard as a clip.
# Explore filter option for an observation's evidence of presence annotation
Scat--evidence = Scat
# Tips how to take good photos
scat-tracks-and-eggs-all-count-as-do-fallen-leaves-fruits = scat, tracks, and eggs all count, as do fallen leaves, fruits, and other parts of a plant or animal.
# Option for showing an observation's scientific name on its photo
Scientific-name = Scientific name
Scientific-Name = Scientific Name
Scientific-Name-Common-Name = Scientific Name (Common Name)
# Title for a search interface
Search = Search
# Title for a search interface
SEARCH = SEARCH
Search-for-a-project = Search for a project
Search-for-a-taxon = Search for a taxon
SEARCH-FOR-A-TAXON = SEARCH FOR A TAXON
SEARCH-LOCATION = SEARCH LOCATION
# Placeholder and accessibility label for the search field on the tunable parameters settings screen
Search-parameters = Search parameters
SEARCH-PROJECTS = SEARCH PROJECTS
# Accessibility label for a saved search, combining what is being searched for with where,
# e.g. "Fungi, California"
Search-subject-comma-place = { $subject }, { $place }
Search-suggestions-with-location = Search suggestions with location
Search-suggestions-without-location = Search suggestions without location
SEARCH-TAXA = SEARCH TAXA
SEARCH-USERS = SEARCH USERS
SEARCH-X-MORE-OBSERVATIONS = SEARCH { $count } MORE OBSERVATIONS
# Loading message shown while searching for wildlife hotspots
Searching-for-hotspots = Searching for hotspots…
# Accessibility label for Identifications button on UserProfile screen
See-identifications-by-this-user = See identifications by this user
# Accessibility label for navigating to journal posts screen
See-journal-posts = See journal posts
# Accessibility label for Observations button on UserProfile screen
See-observations-by-this-user-in-Explore = See observations by this user in Explore
# Accessibility label for Explore button on TaxonDetails screen
See-observations-of-this-taxon-in-explore = See observations of this taxon in explore
# Accessibility label for navigating to project members screen
See-project-members = See project members
# Accessibility label for Species button on UserProfile screen
See-species-observed-by-this-user-in-Explore = See species observed by this user in Explore
Select-a-date-and-time-for-observation = Select a date and time for observation
Select-a-response = Select a response
Select-a-species = Select a species
Select-all-photos = Select all
Select-captive-or-cultivated-status = Select captive or cultivated status
Select-geoprivacy-status = Select geoprivacy status
Select-one-or-more-life-stages-to-filter-observations = Select one or more life stages to filter observations:
Select-or-drag-media = Select or drag media
Select-photo = Select photo
Select-photos-from-your-device-to-create-observations = Select photos from your device to create observations
# Accessibility label for a sound's thumbnail on the Add an ID screen
Select-sound = Select sound
SELECT-THIS-TAXON = SELECT THIS TAXON
# Label for an element that let's you select a user
Select-user = Select user
Selects-iconic-taxon-X = Selects iconic taxon { $iconicTaxon }.
Separate-Photos = Separate Photos
# Month of September
September = September
SETTINGS = SETTINGS
# Button that shares the stabilized video with another app
SHARE = SHARE
Share = Share
SHARE-DEBUG-LOGS = SHARE DEBUG LOGS
Share-location = Share Location
Share-map = Share map
# Preceded by the fragment # Preceded by the fragment, "By uploading your observation to iNaturalist, you can:"
Share-your-observation-where-it-can-help-scientists = Share your observation, where it can help scientists across the world better understand biodiversity.
# Title of a camera tip about mollusks
Shell-from-several-angles = Shell from several angles
SHOP-INATURALIST-MERCH = SHOP INATURALIST MERCH
# Accessibility label for the photo picker button that shows photos already saved or deleted
Show-all-photos = Show all photos
Show-observation-options = Show observation options.
# Body of the camera tip "Top and side views" for insects
Show-the-body-shape-and-wing-patterns-For-butterflies-try-to-get-the-underside-of-the-wings-too = Show the body shape and wing patterns. For butterflies, try to get the underside of the wings too.
# Body of the camera tip "Top of the cap" for fungi
Show-the-color-and-texture-of-the-cap-and-its-shape = Show the color and texture of the cap, and its shape.
# Body of the camera tip "Top view" for echinoderms
Show-the-full-shape-and-colors-For-sea-stars-include-every-arm = Show the full shape and colors. For sea stars, include every arm.
# Body of the camera tip "Stem and what it grows on" for fungi
Show-the-very-base-even-if-its-partly-buried-and-whether-its-growing-on-wood-soil-or-leaves = Show the very base, even if it's partly buried, and whether it's growing on wood, soil, or leaves.
# Body of the camera tip "Claws and legs" for crustaceans
Show-their-size-color-and-shape-Similar-crabs-often-differ-here = Show their size, color, and shape. Similar crabs often differ here.
# Accessibility hint for a selected camera pairs preference bar; tapping it clears the filter
Shows-all-pairs = Shows all pairs.
# Label for button that shows identification suggestions
Shows-identification-suggestions = Shows identification suggestions
# Accessibility hint for the new community member duckling badge
Shows-information-about-new-community-members = Shows information about new community members
# Accessibility hint for button that shows observation creation options
Shows-observation-creation-options = Shows observation creation options
# Accessibility hint for the Unknown choice in Explore taxon search
Shows-observations-without-a-taxon = Shows observations without a taxon.
# Accessibility hint for a camera pairs preference bar; tapping it filters pairs to that camera/lens combination
Shows-only-pairs-with-this-gear = Shows only pairs comparing this gear.
# Label for a photo's exposure time in its camera settings
Shutter-speed = Shutter speed
# Accessibility label for a button that allows user to sign in with their Apple account
Sign-in-with-Apple = Sign in with Apple
# Title of an error alert when Sign in with Apple fails
Sign-in-with-Apple-Failed = Sign in with Apple Failed
# Accessibility label for button that allows user to sign in with their Google account
Sign-in-with-Google = Sign in with Google
Sign-in-with-Google-Failed = Sign in with Google Failed
# Button to vote that two compared photos are about as good
Similar--comparison = Similar
# Body of the camera tip "Whole body from the side" for mammals
Size-shape-and-tail-length-can-tell-identifiers-a-lot-especially-for-larger-mammals = Size, shape, and tail length can tell identifiers a lot, especially for larger mammals.
Skip-for-now = Skip for now
# Button in bulk ID flow to move on without identifying the current observation
SKIP-LEAVE-UNKNOWN = SKIP (LEAVE UNKNOWN)
# Accessibility hint for SKIP-LEAVE-UNKNOWN
Skips-this-observation-and-leaves-it-unknown = Skips this observation and leaves it unknown.
# Warning that parts of the stabilized video will show black edges
Some-frames-still-show-empty-edges = Some frames still show black edges at this zoom.
# Accessibility label for an icon marking an identification that another
# identifier later agreed with
Someone-agreed-with-this-identification = Someone agreed with this identification
# Accessibility label for an icon marking an identification that another
# identifier later disagreed with
Someone-disagreed-with-this-identification = Someone disagreed with this identification
# Generic error message
Something-went-wrong = Something went wrong.
Sorry-this-observation-was-deleted = Sorry, this observation was deleted
# Error message if the app tries to open a URL the operating system can't
# handle
Sorry-we-dont-know-how-to-open-that-URL = Sorry, we don't know how to open that URL: { $url }
# Label for life list sort menu
SORT-LIFE-LIST = SORT LIFE LIST
# Accessibility label for a button that allows users to sort observations
# Label for observations sort menu
SORT-OBSERVATIONS = SORT OBSERVATIONS
# Label for observers sort menu
SORT-OBSERVERS = SORT OBSERVERS
# Label for species sort menu
SORT-SPECIES = SORT SPECIES
# Accessibility label for a sound in the media viewer's thumbnails
Sound = Sound
# Header for a project rule requiring an observation to have a sound
Sound--project-rule = Sound
# Character separating current position and total duration when playing a
# sound, e.g. 00:12 / 03:00 uses "/" as the separator. This can be anything,
# but it should be very short.
sound-playback-separator = /
Sound-recorder = Sound recorder
sound-recorder-help-A-recording-of = A recording of 5-15 seconds is best to help identifiers.
sound-recorder-help-Get-as-close-as-you-can = Get as close as you safely can to record the organism.
sound-recorder-help-Get-closer = Get closer
sound-recorder-help-Keep-it-short = Keep it short
sound-recorder-help-Make-sure = Make sure the sound of your own movement doesn’t cover up the sound of the organism.
sound-recorder-help-One-organism = One organism
sound-recorder-help-Stop-moving = Stop moving
sound-recorder-help-Try-to-isolate = Try to isolate the sound of a single organism. If you can’t, make sure to leave a note of which organism you’re recording.
Sounds = Sounds
Source-List = <0>(Source List: </0><1>{ $source }</1><0>)</0>
Species = Species
# Description of the taxonomic order sort option for species
Species-are-grouped-by-genus-then-family-and-so-on = Species are grouped by genus, then by family, and so on
# Description of the Date Observed: Oldest species sort order
Species-first-observed-least-recently-appear-first = Species first observed least recently appear first
# Description of a life list sort order
Species-first-observed-longest-ago-appear-first = Species first observed longest ago appear first
# Description of a life list sort order
Species-first-observed-most-recently-appear-first = Species first observed most recently appear first
# Description of the Date Observed: Newest species sort order
Species-first-observed-recently-appear-first = Species first observed recently appear first
# Species game explanation of lookalike species; taxon is a species name
Species-game-lookalikes-explanation = Based on { $count } random observations of { $taxon } near your location, these species were most often identified instead:
# Species game explanation when no misidentification data exists; taxon is a species name
Species-game-no-misidentification-data = No misidentification data was found near your location. { $taxon } is a related species in the same taxonomic group.
# Species game score before any guesses, e.g. "0/0"
Species-game-score = { $score }/{ $total }
# Species game score, e.g. "7/10 (70% accuracy)"
Species-game-score-with-accuracy = { $score }/{ $total } ({ $percent }% accuracy)
Species-View = Species View
# Description of a life list sort order
Species-with-the-fewest-observations-on-iNaturalist-appear-first = Species with the fewest observations on iNaturalist appear first
Species-with-the-least-observations-appear-first = Species with the least observations appear first
Species-with-the-most-observations-appear-first = Species with the most observations appear first
# Description of a life list sort order
Species-with-the-most-observations-on-iNaturalist-appear-first = Species with the most observations on iNaturalist appear first
SPECIES-WITHOUT-NUMBER =
    { $count ->
        [one] SPECIES
       *[other] SPECIES
    }
# Header for a project rule requiring an observation to be identified as one
# of the taxa listed below it
Specific-identification--project-rule = Specific identification
# Header for a project rule requiring an observation to be in a place chosen
# by the project
Specific-location--project-rule = Specific location
# Title of a camera tip about echinoderms
Spines-and-texture = Spines and texture
# Body of the camera tip "Colors and patterns" for fishes
Spots-stripes-and-bars-are-often-what-tells-similar-species-apart = Spots, stripes, and bars are often what tells similar species apart.
# Common name of the beetle species Diabrotica undecimpunctata, shown in the
# sample activity feed on the onboarding community identification screen
Spotted-Cucumber-Beetle = Spotted Cucumber Beetle
# Label above the stabilized video, playing beside the original
Stabilized--video-stabilizer = Stabilized
# Label for the standard map type
Standard--map-type = Standard
# Button that starts Audio ID listening to the microphone
START-LISTENING = START LISTENING
# Placeholder text for the start location input in the Wildlife Hotspots tool
Start-location = Start location (e.g. New York, NY)
Start-must-be-before-end = The start date must be before the end date.
Start-upload = Start upload
# Accessibility hint for button that starts recording a sound
Starts-recording-sound = Starts recording sound
Stay-on-this-screen = Stay on this screen while your location loads.
# Title of a camera tip about reptiles
Stay-safe = Stay safe
# Title of a camera tip about fungi
Stem-and-what-it-grows-on = Stem and what it grows on
# Body of the camera tip "Whole plant" for plants
Step-back-and-get-the-whole-plant-plus-a-bit-of-whats-around-it = Step back and get the whole plant, plus a bit of what's around it.
Still-loading = Still loading...
Still-need-help = Still need help? You can file a support request here.
# Accessibility label for a button that stops audio playback
Stop--audio = Stop
# Accessibility label for removing the saved search whose species are excluded
Stop-excluding-saved-search = Stop excluding species in this saved search
# Button that stops Audio ID listening to the microphone
STOP-LISTENING = STOP LISTENING
# Noun label for an unnamed waypoint on a multi-stop route, followed by a number, e.g. "Stop 2"
Stop-noun = Stop
# Button or accessibility label for an interactive element that stops an upload
Stop-upload = Stop upload
# Imperative verb for stopping the recording of a sound
Stop-verb = Stop
# Accessibility hint for a button that stops the recording of a sound
Stops-recording-sound = Stops recording sound
Stops-the-clip = Stops the clip.
Stops-the-recording = Stops the recording.
Stops-the-sound = Stops the sound.
# Settings button and screen title for the breakdown of storage used by the app
STORAGE-USAGE = STORAGE USAGE
# Shown on the storage usage screen when folder sizes could not be read
Storage-usage-could-not-be-measured = Storage usage could not be measured.
# Sort option: distance from camera to subject, nearest first
Subject-distance-Nearest = Subject distance (nearest)
SUBMIT = SUBMIT
SUGGEST-GENUS = SUGGEST GENUS
SUGGEST-ID = SUGGEST ID
# Identification category
supporting--identification = Supporting
Switches-to-tab = Switches to { $tab } tab.
Sync-observations = Sync observations
Syncing = Syncing...
Tags-the-ID-as-right = Tags the ID as right.
Tags-the-ID-as-wrong = Tags the ID as wrong.
# Help text for the button that opens the multi-capture camera
Take-photo = Take photo
# Label for the button that opens the AI camera to take photos for a new observation
Take-photos = Take photos
Tap-here-to-switch-to-Advanced-Mode = Tap here to switch to Advanced Mode
# Shown in place of a group of observations that failed to load, prompting the user to
# request them again
Tap-to-try-loading-again = Tap to try loading again
# label in project requirements
Taxa = Taxa
TAXON = TAXON
# Settings screen
TAXON-NAMES-DISPLAY = TAXON NAMES DISPLAY
# Sort option: observations in taxonomic order, i.e. sorted by their full scientific classification
Taxonomic-order = Taxonomic order
# Shown above Explore results in taxonomic order when the search has more than it can sort
Taxonomic-order-covers-the-1000-most-recently-added-observations = Taxonomic order covers the 1,000 most recently added observations
# Shown above Explore species in taxonomic order when the search has more than it can sort
Taxonomic-order-covers-the-2000-most-observed-species = Taxonomic order covers the 2,000 most observed species
# Message of a dialog asking whether to download every observation for taxonomic order
Taxonomic-order-downloads-all-observations-which-may-take-a-while = Sorting in taxonomic order downloads all of these observations to this device. That may take a while.
TAXONOMIC-RANKS = TAXONOMIC RANKS
# Header for a block of text describing a taxon's taxonomy
TAXONOMY-header = TAXONOMY
TEAM = TEAM
# Storage category: photo copies kept briefly while creating or editing observations
Temporary-photos--storage = Temporary photos
Temporary-photos--storage-description = Copies made while adding photos, cleared on the next launch
TERMS-OF-USE = TERMS OF USE
Terms-of-Use = Terms of Use
Thank-you-for-sharing-your-feedback = Thank you for sharing your feedback to help us improve!
Thanks-for-using-any-suggestions = Thanks for using this app! Do you have any suggestions for the people who make it?
That-email-is-already-associated-with-an-account = That email is already associated with an account.
That-user-profile-doesnt-exist = That user profile doesn't exist
That-username-is-unavailable = That username is unavailable
# Title on the match screen, when there is no top suggestion but other suggestions with low confidence
The-AI-is-not-confident-It-may-be-one-of-the-IDs-below = The AI is not confident. It may be one of the IDs below.
# Text on Match screen when there are no suggestions found at all for a user photo
The-AI-is-not-confident-Upload-to-ask-the-community = The AI is not confident. Upload to ask the community.
# Explanation on observation details for an observation with Research Grade quality grade
The-community-agrees-on-an-identification = The community agrees on an identification, and this observation can now more easily be used to make new discoveries and protect nature.
# Onboarding Research Grade screen: checklist item completing "Your
# observation can become Research Grade when:". Text in <1> tags is bold
the-community-vets-the-identification = <0>the community </0><1>vets the identification</1>
The-exact-location-will-be-hidden = The exact location will be hidden publicly, and instead generalized to a larger area. (Threatened and endangered species are automatically obscured).
# Onboarding Impact screen: body of a story about a moth rediscovered in New
# Zealand. The Frosted Phoenix is the moth's common name
The-Frosted-Phoenix-hadnt-been-spotted-in-decades = The Frosted Phoenix hadn't been spotted in decades and was once thought extinct... until a tourist shared a photo on iNaturalist without realizing what it was.
# Description for modal that pops up when user first logs in and goes to notifications screen
The-iNaturalist-community-will-help-verify-and-refine-identifications = The iNaturalist community will help verify and refine identifications on your observations to create Research Grade data for science and conservation.
The-iNaturalist-Network = The iNaturalist network is a collection of localized websites that are fully connected to the global iNaturalist community. Network sites are supported by local institutions that promote local use and facilitate the use of data from iNaturalist to benefit local biodiversity.
# Describes what happens when geoprivacy is set to private
The-location-will-not-be-visible-to-others = The location will not be visible to others, which might make the observation impossible to identify.
The-models-that-suggest-species = The models that suggest species based on visual similarity and location are thanks in part to collaborations with Sara Beery, Tom Brooks, Elijah Cole, Christian Lange, Oisin Mac Aodha, Pietro Perona, and Grant Van Horn.
# Placeholder where the stabilized video's preview will appear
The-preview-appears-here-once-the-motion-is-analyzed = The preview appears here once the motion is analyzed.
# Body of the camera tip "Tracks and scat" for mammals
These-count-too-Put-something-near-them-for-scale-like-a-coin-or-your-shoe = These count, too! Put something near them for scale, like a coin or your shoe.
# Shown when an Audio ID clip was deleted
This-clip-is-no-longer-saved = This clip is no longer saved.
This-comment-was-hidden-for-violating-community-guidelines-or-terms = This comment was hidden for violating Community Guidelines or Terms of Use.
This-identification-was-hidden-for-violating-community-guidelines-or-terms = This identification was hidden for violating Community Guidelines or Terms of Use.
This-image-was-hidden-for-violating-community-guidelines-or-terms = This photo was hidden for violating Community Guidelines or Terms of Use.
#  Wild status sheet descriptions
This-is-a-wild-organism = This is a wild organism and wasn't placed in this location by humans.
This-is-how-taxon-names-will-be-displayed = This is how all taxon names will be displayed to you across iNaturalist:
# Text shown only for new users on their own ID on their first few observations
This-is-your-identification-other-people-may-help-confirm-it = This is your identification. Other people may help confirm it!
# Body of the camera tip "Head from top and side" for reptiles
This-matters-most-for-snakes-since-the-scales-on-the-head-are-often-what-identifiers-use-to-name = This matters most for snakes, since the scales on the head are often what identifiers use to name the species.
This-may-take-a-few-seconds = This may take a few seconds.
This-observation-has-no-comments-or-identifications-yet = This observation has no comments or identifications yet.
This-observation-has-not-met-the-conditions-required-to-meet-Research-Grade = This observation has not met the conditions required to meet Research Grade status
# Title on observation details for an observation with casual quality grade
This-observation-is-casual = This observation is casual.
# Title on observation details for an observation with Research Grade quality grade
This-observation-is-Research-Grade = This observation is Research Grade
# Subtitles on Add to Projects membership rule rows
This-observation-must-be-in-a-specific-location = This observation must be in a specific location specified by the project. Please check the project page for details.
This-observation-must-be-marked-captive-cultivated = This observation must be marked captive/cultivated.
This-observation-must-be-marked-wild = This observation must be marked wild.
This-observation-must-be-marked-wild-have-photo = This observation must be marked wild, have photo or sound evidence, have a date, and have a location.
This-observation-must-have-a-location = This observation must have a location.
This-observation-must-have-an-identification = This observation must have an identification.
This-observation-must-have-an-identification-in-the-following-taxon = This observation must have an identification in the following taxon:
This-observation-must-have-photo-evidence = This observation must have photo evidence.
This-observation-must-have-photo-or-sound-evidence = This observation must have photo or sound evidence.
This-observation-must-have-sound-evidence = This observation must have sound evidence.
This-observation-needs-more-identifications = This observation needs more identifications to reach Research Grade status
# Title on observation details for an observation with needs ID quality grade
This-observation-needs-more-identifications--status-title = This observation needs more identifications
This-observer-has-opted-out-of-the-Community-Taxon = This observer has opted out of the Community Taxon
This-organism-was-placed-by-humans = This organism was placed in this location by humans. This applies to things like garden plants, pets, and zoo animals.
This-sound-was-hidden-for-violating-community-guidelines-or-terms = This sound was hidden for violating Community Guidelines or Terms of Use.
This-user-has-no-followers = This user has no followers.
This-user-has-not-joined-any-projects = This user has not joined any projects.
This-user-is-not-following-anyone = This user is not following anyone.
To-add-to-this-project-all-required-fields-must-be-filled = To add to this project, all required fields must be filled
To-sync-your-observations-to-iNaturalist = To sync your observations to iNaturalist, please log in.
To-view-nearby-organisms-please-enable-location = To view nearby organisms, please enable location.
To-view-nearby-projects-please-enable-location = To view nearby projects, please enable location.
To-view-this-observations-Collection-and-Umbrella-Projects = To view this observation’s Collection and Umbrella Projects, go to its observation page once it’s uploaded.
# Onboarding Research Grade screen: headline. Text in <1> tags is underlined
Together-we-help-observations-reach-Research-Grade = <0>Together, we help observations reach </0><1>Research Grade</1><0>.</0>
Toggle-map-type = Toggle map type
# Accessibility hint for tapping a collapsible section header
Toggles-the-section-open-or-closed = Toggles the section open or closed.
# Title of a camera tip about insects
Top-and-side-views = Top and side views
# Accessibility label for a button opening the most-faved sound observations of a species
Top-faved-sounds = Top-faved sounds
TOP-ID-SUGGESTION = TOP ID SUGGESTION
# Title of a camera tip about fungi
Top-of-the-cap = Top of the cap
# Title of a camera tip about arachnids
Top-view--arachnids = Top view
# Title of a camera tip about crustaceans
Top-view--crustaceans = Top view
# Title of a camera tip about echinoderms
Top-view--echinoderms = Top view
# Total driving time (without parking) for the selected route on the Wildlife Hotspots screen
Total-drive-time =
    Total drive: { $hours ->
        [0] { $minutes } min
       *[other] { $hours } h { $minutes } min
    }
# Header above the total storage used by the app on the storage usage screen
TOTAL-STORAGE-USED = TOTAL STORAGE USED
# Explore filter option for an observation's evidence of presence annotation
Track--evidence = Track
# Switch label for enabling continuous background location tracking
Track-location-in-the-background = Track location in the background
# Legend label for the marker showing a location from tracked history
Tracked-location = Tracked location
# Title of the Android foreground service notification while tracking location
Tracking-your-location = Tracking your location
# Title of a camera tip about mammals
Tracks-and-scat = Tracks and scat
Traditional-Project = Traditional Project
Traditional-Projects = Traditional Projects
# Accessibility hint for the banner shown above Explore results when they may be out of date
Tries-to-load-the-latest-results = Tries to load the latest results.
# Body of the camera tip "Head, beak, and body" for birds
Try-to-get-the-head-beak-and-body-in-focus-Their-shapes-say-a-lot-about-what-kind-of-bird-it-is = Try to get the head, beak, and body in focus. Their shapes say a lot about what kind of bird it is.
# Label for a tunable parameter in settings
Tunable-advancedModeOnboardingObservations = Advanced mode prompt observations
# Description of a tunable parameter in settings
Tunable-advancedModeOnboardingObservations-description = Once you have this many observations while in the default mode, My Observations shows a banner offering to switch you to advanced mode.
# Label for a tunable parameter in settings
Tunable-aiCameraConfidenceThreshold = AI Camera confidence threshold
# Description of a tunable parameter in settings
Tunable-aiCameraConfidenceThreshold-description = How sure the AI Camera must be, from 0 to 100 percent, before it shows a prediction on screen. Lower values show a guess sooner but are wrong more often; higher values show fewer, more reliable predictions.
# Label for a tunable parameter in settings
Tunable-aiCameraCropRatio = AI Camera crop ratio
# Description of a tunable parameter in settings
Tunable-aiCameraCropRatio-description = How much of the camera frame, from 0.1 to 1, the AI Camera looks at, measured from the center. 1 uses the whole frame; lower values ignore the edges, which helps when the organism is small and in the middle of the view.
# Label for a tunable parameter in settings
Tunable-aiCameraFps = AI Camera frames per second
# Description of a tunable parameter in settings
Tunable-aiCameraFps-description = How many camera frames the AI Camera analyzes each second. Higher values update the prediction faster as you move the camera, but use more battery and can make the phone warm.
# Label for a tunable parameter in settings
Tunable-aiCameraStoredResults = AI Camera smoothing frames
# Description of a tunable parameter in settings
Tunable-aiCameraStoredResults-description = How many recent frames the AI Camera averages together before showing a prediction. More frames give a steadier prediction that flickers less, but it takes longer to change when you point at something new.
# Label for a tunable parameter in settings
Tunable-audioIdBirdGeoThreshold = Audio ID bird range threshold
# Description of a tunable parameter in settings
Tunable-audioIdBirdGeoThreshold-description = Birds that are less likely than this, from 0 to 1, to occur at your location and time of year are left out of Audio ID entirely. Higher values remove more out-of-range birds but can drop rare visitors.
# Label for a tunable parameter in settings
Tunable-audioIdCallGapSeconds = Audio ID call gap (seconds)
# Description of a tunable parameter in settings
Tunable-audioIdCallGapSeconds-description = When finding a call in a recording, pieces of the call separated by a pause no longer than this many seconds are joined into one call instead of being treated separately.
# Label for a tunable parameter in settings
Tunable-audioIdCallLogit = Audio ID call logit
# Description of a tunable parameter in settings
Tunable-audioIdCallLogit-description = Used to find where in a 15 second recording a call actually is, so the saved clip can be trimmed to it. Moments where the model's raw score (logit) is at or above this value count as part of the call. Lower values make the found call longer.
# Label for a tunable parameter in settings
Tunable-audioIdCallPaddingBins = Audio ID call padding (1/3 s steps)
# Description of a tunable parameter in settings
Tunable-audioIdCallPaddingBins-description = Extra audio kept before and after a found call when trimming its clip, in steps of one third of a second. 3 adds one second on each side.
# Label for a tunable parameter in settings
Tunable-audioIdCallPeakRange = Audio ID call peak range
# Description of a tunable parameter in settings
Tunable-audioIdCallPeakRange-description = For a faint call whose loudest moment scores below the call logit, moments within this many logit points of that loudest moment still count as part of the call. Higher values make faint calls longer.
# Label for a tunable parameter in settings
Tunable-audioIdDimAfterSeconds = Audio ID dim after (seconds)
# Description of a tunable parameter in settings
Tunable-audioIdDimAfterSeconds-description = Seconds without a touch before the Audio ID screen goes dark to save battery while it keeps listening. Tap the screen to wake it.
# Label for a tunable parameter in settings
Tunable-audioIdMinCallSeconds = Audio ID minimum call length (seconds)
# Description of a tunable parameter in settings
Tunable-audioIdMinCallSeconds-description = Shortest length, in seconds, a trimmed call clip can be. Shorter calls are widened around their middle to this length so the clip is long enough to hear and identify.
# Label for a tunable parameter in settings
Tunable-audioIdNewCallGapSeconds = Audio ID new call gap (seconds)
# Description of a tunable parameter in settings
Tunable-audioIdNewCallGapSeconds-description = If a species is not heard for this many seconds, hearing it again counts as a new call: it adds to the species' call count and saves a new sound clip.
# Label for a tunable parameter in settings
Tunable-audioIdNonBirdGeoThreshold = Audio ID non-bird range threshold
# Description of a tunable parameter in settings
Tunable-audioIdNonBirdGeoThreshold-description = Like the bird range threshold, but for frogs, insects, mammals, and other non-birds. Usually kept much lower than the bird value, because range data for non-birds is sparser.
# Label for a tunable parameter in settings
Tunable-audioIdRealertDays = Audio ID re-alert after (days)
# Description of a tunable parameter in settings
Tunable-audioIdRealertDays-description = After a species has made the phone vibrate, it will not vibrate again for this many days, unless it is a species you have not observed recently (see the recent observation window).
# Label for a tunable parameter in settings
Tunable-audioIdRecentObsDays = Audio ID recent observation window (days)
# Description of a tunable parameter in settings
Tunable-audioIdRecentObsDays-description = Species you have no research grade observation of within this many days vibrate on every new call, so you notice species you still need. Set to 0 to turn this off.
# Label for a tunable parameter in settings
Tunable-audioIdThreshold = Audio ID detection threshold
# Description of a tunable parameter in settings
Tunable-audioIdThreshold-description = Minimum model score, from 0 to 1, for a species to count as heard and be added to the Audio ID list. Lower values list more species, including more wrong ones.
# Label for a tunable parameter in settings
Tunable-audioIdVibrateThreshold = Audio ID vibration threshold
# Description of a tunable parameter in settings
Tunable-audioIdVibrateThreshold-description = Minimum model score, from 0 to 1, for a heard species to make the phone vibrate. Keep it at or above the detection threshold so only confident detections buzz.
# Label for a tunable parameter in settings
Tunable-autoAdvancedModeObservations = Auto advanced mode observations
# Description of a tunable parameter in settings
Tunable-autoAdvancedModeObservations-description = When you sign in, if your account already has at least this many observations, the app switches to advanced mode for you.
# Label for a tunable parameter in settings
Tunable-cropPreloadAhead = Photos to preload for cropping
# Description of a tunable parameter in settings
Tunable-cropPreloadAhead-description = How many photos are prepared at full resolution in advance so cropping opens without waiting: the next photos in a bulk crop, the first ones in Group Photos, and the ones the photo picker opens on. Prepared photos are kept across restarts. 0 turns this off.
# Label for a tunable parameter in settings
Tunable-cropSourcesCacheMb = Crop source cache size (MB)
# Description of a tunable parameter in settings
Tunable-cropSourcesCacheMb-description = Most space, in megabytes, used for full-size copies of photos prepared for cropping. The oldest unused copies are removed when the limit is reached.
# Label for a tunable parameter in settings
Tunable-decodedImageCacheMb = Decoded photo memory (MB)
# Description of a tunable parameter in settings
Tunable-decodedImageCacheMb-description = Most memory, in megabytes, used to keep photos ready to show again without decoding them. Lower uses less memory; photos are decoded again from the image cache when needed. Takes effect after restarting the app.
# Shows the default value of a tunable parameter and its allowed range
Tunable-default-and-range = Default { $default } · Range { $min }–{ $max }
# Label for a tunable parameter in settings
Tunable-defaultObsLocationAccuracyM = Default location accuracy (m)
# Description of a tunable parameter in settings
Tunable-defaultObsLocationAccuracyM-description = Accuracy, in meters, assumed for an observation that has a location but no recorded accuracy. It sets how far a map zooms in when showing that observation.
# Label for a tunable parameter in settings
Tunable-gameLookalikeRadiusKm = Species game lookalike radius (km)
# Description of a tunable parameter in settings
Tunable-gameLookalikeRadiusKm-description = Lookalike species, used as the wrong answers in the species game, are chosen from observations within this many kilometers of you, and are used only if they have been observed within this distance too.
# Label for a tunable parameter in settings
Tunable-gamePoolSize = Species game photos per round
# Description of a tunable parameter in settings
Tunable-gamePoolSize-description = How many photos are downloaded at a time for each species in the species game. Higher values give more variety before photos repeat, but each download is bigger.
# Label for a tunable parameter in settings
Tunable-gridSubjectMinConfidence = Grid subject confidence
# Description of a tunable parameter in settings
Tunable-gridSubjectMinConfidence-description = Detector confidence needed to frame the subject in the observation grid. Below it, the whole photo is shown.
# Label for a tunable parameter in settings
Tunable-identifyPhotoPrefetchAhead = Identify photos downloaded ahead
# Description of a tunable parameter in settings
Tunable-identifyPhotoPrefetchAhead-description = How many of the next observations in Identify have their photos downloaded before you get to them. Higher values mean less waiting for photos, but use more data. 0 turns this off.
# Label for a tunable parameter in settings
Tunable-importMaxSectionSize = Photo import max section size
# Description of a tunable parameter in settings
Tunable-importMaxSectionSize-description = Largest number of photos one photo importer section can hold. A bigger section is split where the time between photos is longest.
# Label for a tunable parameter in settings
Tunable-importSectionGapMinutes = Photo import grouping gap (minutes)
# Description of a tunable parameter in settings
Tunable-importSectionGapMinutes-description = In the photo importer, photos taken this many minutes or more apart are put in separate sections. Photos taken closer together than this are grouped, as they are often of the same organism.
# Label for a tunable parameter in settings
Tunable-jsHeapPauseMinutes = JS heap profile pause (minutes)
# Description of a tunable parameter in settings
Tunable-jsHeapPauseMinutes-description = How many minutes the app waits between JavaScript memory profiles. 0 starts the next one as soon as the last ends.
# Label for a tunable parameter in settings
Tunable-jsHeapSampleKB = JS heap profile sampling (KB)
# Description of a tunable parameter in settings
Tunable-jsHeapSampleKB-description = While a JavaScript memory profile runs, the app records where memory was allocated about once every this many kilobytes, and reports what is still in use to the developers. Smaller values give more detail but slow the app more. 0 turns it off.
# Label for a tunable parameter in settings
Tunable-jsHeapSampleMinutes = JS heap profile length (minutes)
# Description of a tunable parameter in settings
Tunable-jsHeapSampleMinutes-description = How many minutes each JavaScript memory profile runs before it is reported. The app runs a little slower while one is running.
# Label for a tunable parameter in settings
Tunable-locationAccuracyDeadlineSeconds = Location accuracy wait (seconds)
# Description of a tunable parameter in settings
Tunable-locationAccuracyDeadlineSeconds-description = Most seconds to wait for a location as accurate as the target. If the target isn't reached in time, the most accurate location found so far is used.
# Label for a tunable parameter in settings
Tunable-locationHistoryDistanceM = Location history distance (m)
# Description of a tunable parameter in settings
Tunable-locationHistoryDistanceM-description = While location history is on, a new point is recorded only after you move at least this many meters. Larger values save battery and storage but give a coarser track.
# Label for a tunable parameter in settings
Tunable-locationHistoryIntervalMinutes = Location history interval (minutes)
# Description of a tunable parameter in settings
Tunable-locationHistoryIntervalMinutes-description = Least time, in minutes, between recorded location history points on Android. Larger values save battery but give a coarser track.
# Label for a tunable parameter in settings
Tunable-locationHistoryMaxAccuracyM = Location history max error (m)
# Description of a tunable parameter in settings
Tunable-locationHistoryMaxAccuracyM-description = Location history points whose accuracy is worse than this many meters are ignored when estimating a photo's location, as long as more accurate points are available.
# Label for a tunable parameter in settings
Tunable-locationMatchMaxGapHours = Location match max gap (hours)
# Description of a tunable parameter in settings
Tunable-locationMatchMaxGapHours-description = To give a photo without a location a location from your location history, a history point must be within this many hours of when the photo was taken. If none is close enough, no location is added.
# Label for a tunable parameter in settings
Tunable-matchHighConfidence = Match high confidence
# Description of a tunable parameter in settings
Tunable-matchHighConfidence-description = Confidence score, from 0 to 100, at or above which the match screen says you observed the suggested taxon, rather than that you likely observed it.
# Label for a tunable parameter in settings
Tunable-matchLikelyConfidence = Match likely confidence
# Description of a tunable parameter in settings
Tunable-matchLikelyConfidence-description = Confidence score, from 0 to 100, at or above which the match screen says you likely observed the suggested taxon. Below this it says you may have observed it.
# Label for a tunable parameter in settings
Tunable-maxConcurrentUploads = Concurrent uploads
# Description of a tunable parameter in settings
Tunable-maxConcurrentUploads-description = How many observations are uploaded at the same time. Higher values can finish a large queue sooner on a fast connection, but each upload gets a smaller share of a slow connection.
# Label for a tunable parameter in settings
Tunable-maxPhotoInspectZoom = Max photo inspection zoom
# Label for a tunable parameter in settings
Tunable-maxPhotosPerObservation = Max photos per observation
# Description of a tunable parameter in settings
Tunable-maxPhotosPerObservation-description = Largest number of photos one observation can have. The camera and photo picker stop adding photos once an observation reaches this number.
# Description of a tunable parameter in settings
Tunable-maxPhotoZoom-description = How far you can zoom in on a photo that has a zoom slider, whether identifying, playing the IDing game or cropping, as a multiple of its fitted size. 20 means up to 20 times larger.
# Label for a tunable parameter in settings
Tunable-mediaCacheDays = Media cache lifetime (days)
# Description of a tunable parameter in settings
Tunable-mediaCacheDays-description = How many days temporary media files are kept before they are deleted: brightness-adjusted photos, audio taken from imported videos, photo thumbnails, and photos prepared for cropping but never cropped. They are recreated when needed.
# Label for a tunable parameter in settings
Tunable-nativeHeapSampleEvery = Native memory profile sampling
# Description of a tunable parameter in settings
Tunable-nativeHeapSampleEvery-description = The app records where about one in this many native memory allocations was made, and reports what is still in use to the developers when memory use climbs. Smaller values give more detail but slow the app more. 0 turns it off. Takes effect after the app restarts.
# Settings button and screen title for adjusting hard-coded app parameters
TUNABLE-PARAMETERS = TUNABLE PARAMETERS
# Note at the top of the tunable parameters settings screen
Tunable-parameters-restart-note = Changes take effect after restarting the app. Values outside the allowed range are clamped.
# Label for a tunable parameter in settings
Tunable-placeSearchMaxSuggestions = Place search suggestions
# Description of a tunable parameter in settings
Tunable-placeSearchMaxSuggestions-description = Largest number of place suggestions shown while you type a place or address in the location search.
# Label for a tunable parameter in settings
Tunable-remoteImageCacheMb = Image cache size (MB)
# Description of a tunable parameter in settings
Tunable-remoteImageCacheMb-description = Most space, in megabytes, used to keep photos downloaded from iNaturalist so they show instantly the next time. When the limit is reached, the images not shown for the longest time are removed.
# Section header on the tunable parameters settings screen
Tunable-section-ai = AI AND SUGGESTIONS
# Section header on the tunable parameters settings screen
Tunable-section-audio = AUDIO ID
# Section header on the tunable parameters settings screen
Tunable-section-camera = CAMERA AND MEDIA
# Section header on the tunable parameters settings screen
Tunable-section-diagnostics = DIAGNOSTICS
# Section header on the tunable parameters settings screen
Tunable-section-explore = EXPLORE AND HOTSPOTS
# Section header on the tunable parameters settings screen
Tunable-section-game = SPECIES GAME
# Section header on the tunable parameters settings screen
Tunable-section-interface = INTERFACE
# Section header on the tunable parameters settings screen
Tunable-section-location = LOCATION
# Section header on the tunable parameters settings screen
Tunable-section-storage = STORAGE AND OFFLINE
# Section header on the tunable parameters settings screen
Tunable-section-uploads = UPLOADS AND IMPORT
# Section header on the tunable parameters settings screen
Tunable-section-usb = USB IMPORT
# Label for a tunable parameter in settings
Tunable-subjectCropFrameFraction = Subject framing size
# Description of a tunable parameter in settings
Tunable-subjectCropFrameFraction-description = How much of the screen a detected subject fills when a photo is zoomed in on it, as a fraction of the screen's shorter side. 1 fills the screen edge to edge; lower values leave more of the surroundings visible.
# Label for a tunable parameter in settings
Tunable-subjectDetectionConcurrency = Subject detections at once
# Description of a tunable parameter in settings
Tunable-subjectDetectionConcurrency-description = How many photos are checked at the same time to find their subject. Higher values finish a batch of photos sooner but use more memory and battery.
# Label for a tunable parameter in settings
Tunable-syncedPhotoFolderMaxGb = Uploaded photo folder size (GB)
# Description of a tunable parameter in settings
Tunable-syncedPhotoFolderMaxGb-description = Most space, in gigabytes, used by copies of your photos that are kept in the app after they have uploaded. When the limit is exceeded, the largest uploaded copies more than a day old are deleted first. Photos not yet uploaded are never deleted.
# Label for a tunable parameter in settings
Tunable-targetLocationAccuracyM = Target location accuracy (m)
# Description of a tunable parameter in settings
Tunable-targetLocationAccuracyM-description = When getting your location, the app stops refining it once the reported accuracy is this many meters or better. Smaller values give a more precise location but can take longer and use more battery.
# Label for a tunable parameter in settings
Tunable-uploadMaxDimension = Upload photo size (px)
# Description of a tunable parameter in settings
Tunable-uploadMaxDimension-description = Photos are resized before upload so their longest side is at most this many pixels. Larger values keep more detail but make uploads slower; values that are too large can be rejected by the server.
# Label for a tunable parameter in settings
Tunable-uploadMaxMb = Upload photo max size (MB)
# Description of a tunable parameter in settings
Tunable-uploadMaxMb-description = A photo file larger than this many megabytes is resized again just before upload, so oversized files don't get rejected by the server.
# Label for a tunable parameter in settings
Tunable-uploadMaxRetries = Upload retries
# Description of a tunable parameter in settings
Tunable-uploadMaxRetries-description = How many more times a failed upload request is tried, a few seconds apart, before the error is reported. 0 means no retries.
# Label for a tunable parameter in settings
Tunable-uploadTimeoutMinutes = Upload timeout (minutes)
# Description of a tunable parameter in settings
Tunable-uploadTimeoutMinutes-description = How many minutes an observation can keep trying to upload before it stops and is marked as failed.
# Label for a tunable parameter in settings
Tunable-usbStagingRetentionDays = Days to keep USB originals
# Description of a tunable parameter in settings
Tunable-usbStagingRetentionDays-description = How many days the app keeps its copies of photos imported from USB, counted from when they finish uploading to iNaturalist or from when you delete them in the photo picker or Group Photos. Photos that are neither uploaded nor deleted are kept until they are. Photos on observations you fave are also saved to your photo library.
Umbrella-Project = Umbrella Project
# Title of a camera tip about fungi
Underside = Underside
# Accessibility label for the button in Group Photos that reverts the last
# remove, combine, separate, or duplicate
Undo-last-change = Undo last change
UNFOLLOW = UNFOLLOW
UNFOLLOW-USER = UNFOLLOW USER?
# Country name, shown as the location of a story on the onboarding Impact screen
United-Kingdom = United Kingdom
# Country name, shown as the location of a story on the onboarding Impact screen
United-States = United States
# Text to show when a taoxn rank is unknown or missing
Unknown--rank = Unknown
# Text to show when a taxon or identification is unknown or missing
Unknown--taxon = Unknown
# Text to show when a user (or their name) is unknown or missing
Unknown--user = Unknown
# Generic error message
Unknown-error = Unknown error
# Shown when a photo has no camera or lens information
Unknown-gear = Unknown gear
Unknown-organism = Unknown organism
Unobserved-by-me = Unobserved by me
Unreviewed-observations-only = Unreviewed observations only
# Progress while the stabilized video's preview is rendered again after a settings change
Updating-preview-x-percent = Updating preview… { $percent }%
Upload-Complete = Upload Complete
Upload-in-progress = Upload in progress
UPLOAD-NOW = UPLOAD NOW
Upload-photos = Upload photos
Upload-Progress = Upload { $uploadProgress } percent complete
UPLOAD-TO-INATURALIST = UPLOAD TO INATURALIST
# Shows the number of observations a user can upload to iNat from my observations page
Upload-x-observations =
    Upload { $count ->
        [one] 1 observation
       *[other] { $count } observations
    }
Upload-your-observations-to-contribute-data-to-help-save-species = Upload your observations to contribute data to help save species.
# Describes whether a user made this observation from web, iOS, or Android
Uploaded-via-application = Uploaded via: { $application }
# Shows the progress of uploads for X of Y observations, but omits the
# word "observations" so the message won't get cut off on small screens
Uploading-x-of-y = Uploading { $currentUploadCount } of { $total }
# Shows the number of observations a user is currently uploading out of total on my observations page
Uploading-x-of-y-observations =
    { $total ->
        [one] Uploading { $currentUploadCount } observation
       *[other] Uploading { $currentUploadCount } of { $total } observations
    }
# Settings label for what happens to photos on a USB drive after they are imported
USB-import-after-importing = After importing photos:
# Describes USB photo import before a folder has been chosen
USB-import-choose-folder = Choose a folder on a USB drive or in Files, then import its new photos from the button on My Observations.
# Notification title shown when a USB photo import finishes
USB-import-complete = Photo import complete
# Notification body shown when a USB photo import finishes and the photos were deleted from the drive
USB-import-complete-deleted-message =
    { $count ->
        [one] { $count } photo was imported and deleted from the drive.
       *[other] { $count } photos were imported and deleted from the drive.
    }
# Notification body shown when a USB photo import finishes
USB-import-complete-message =
    { $count ->
        [one] { $count } photo was imported.
       *[other] { $count } photos were imported.
    }
# Describes USB photo import once a folder has been chosen
USB-import-folder-chosen = Import new photos in "{ $folder }" from the button on My Observations.
# Describes USB photo import when a folder has been chosen but the drive
# holding it is not currently connected
USB-import-folder-chosen-drive-not-connected = Connect this drive, then import its new photos from the button on My Observations.
# Warns that the chosen folder is one folder created by a camera on a memory
# card, which the camera stops adding to when the card is formatted or replaced
USB-import-folder-is-a-camera-subfolder = "{ $folder }" is one folder created by your camera. When you format the card or use another one, your camera starts a new folder, and photos in it will not be imported. Choose the DCIM folder or the whole drive instead.
# Settings explanation of how USB photo import works
USB-import-how-it-works = Import photos from a camera's memory card or another USB drive connected to this device. Choose the folder your camera saves photos to, usually DCIM or the whole drive. Once a folder is chosen, an import button appears at the top of My Observations. Tap it while the drive is connected to copy new photos into your photo library, then choose them in the photo importer to create observations. Photos that were already imported are skipped.
# Storage category: original photos copied off a USB drive
USB-imports--storage = USB imports
USB-imports--storage-description = Originals copied off a USB drive, kept until faved or expired
# Section header in settings for photo import from a USB drive
USB-PHOTO-IMPORT = USB PHOTO IMPORT
Use-iNaturalist-to-identify-any-living-thing = Use iNaturalist to identify any living thing
# Text for a button prompting the user to grant access to location
USE-LOCATION = USE LOCATION
Use-the-devices-other-camera = Use the device's other camera.
Use-the-iNaturalist-camera-to-see-real-time-identifications-and-take-photos = Use the iNaturalist camera to see real-time identifications and take photos!
Use-your-devices-microphone-to-record-animal-sounds-and-share-them = Use your device’s microphone to record animal sounds and share them to get identifications and contribute to science!
USER = USER
User = User { $userHandle }
# Onboarding community identification screen: header of a sample activity feed
# entry where another person commented on the user's observation. userName is
# a username. Text in <1> tags is bold
user-added-a-comment = <1>{ $userName }</1><0> added a comment</0>
# Onboarding community identification screen: header of a sample activity feed
# entry where another person identified the user's observation. userName is a
# username. Text in <1> tags is bold
user-identified-your-observation = <1>{ $userName }</1><0> identified your observation!</0>
# Appears above the text fields
USERNAME-OR-EMAIL = USERNAME OR EMAIL
# label in project requirements
Users = Users
Using-location = Using location
# Header for a project rule requiring an observation to be eligible for
# Research Grade
Verifiable--project-rule = Verifiable
# Onboarding carousel slide 3 description
Verified-IDs-are-used-for-science-and-conservation = Verified IDs are used for science and conservation
# Listing of app and build versions
Version-app-build = Version { $appVersion } ({ $buildVersion })
# Title of the video stabilizer tool, and its menu item
VIDEO-STABILIZER = VIDEO STABILIZER
# Alert title when the video stabilizer hits an error
Video-stabilizer-failed = Couldn’t stabilize the video
# Introduction on the video stabilizer screen
Video-stabilizer-intro = Import a video from Photos to hold its background steady and crop in closer. The stabilized copy keeps the original’s sound, date, location, and camera details.
# Shown on platforms the video stabilizer doesn't support
Video-stabilizer-is-only-available-on-iOS = The video stabilizer is only available on iOS.
# Storage category: videos saved in the app
Videos--storage = Videos
Videos--storage-description = Videos saved in the app
# Button that opens the full list and map of recorded location history points
View-all-location-points = View all location points
VIEW-ALL-X-PLACES = VIEW ALL { $count } PLACES
VIEW-ALL-X-PROJECTS = VIEW ALL { $count } PROJECTS
VIEW-ALL-X-TAXA = VIEW ALL { $count } TAXA
VIEW-ALL-X-USERS = VIEW ALL { $count } USERS
VIEW-CHILDREN-TAXA = VIEW CHILDREN TAXA
VIEW-DATA-QUALITY-ASSESSMENT = VIEW DATA QUALITY ASSESSMENT
VIEW-EDUCATORS-GUIDE = VIEW EDUCATOR'S GUIDE
# Button on user profile that displays a list of users that follow that user
VIEW-FOLLOWERS = VIEW FOLLOWERS
# Button on user profile that displays a list of users that the user is following
VIEW-FOLLOWING = VIEW FOLLOWING
View-in-browser = View in browser
VIEW-IN-EXPLORE = VIEW IN EXPLORE
VIEW-INATURALIST-HELP = VIEW INATURALIST HELP
# Header for a sheet of options for the current Explore view
VIEW-OPTIONS = VIEW OPTIONS
# Accessibility label for tapping an image to open the full observation
# Button or accessibility label for an element that lets the user view a
# photo
View-photo = View photo
View-photo-licensing-info = View photo licensing info
VIEW-PROJECT-REQUIREMENTS = VIEW PROJECT REQUIREMENTS
# Button that lets user view a list of projects related to the observation or user profile they're viewing
VIEW-PROJECTS = VIEW PROJECTS
View-sound = View sound
# Label for a button that shows identification suggestions for an observation
# or photo
View-suggestions = View suggestions
# Accessibility label for tapping a taxon name to open its details page
View-taxon = View taxon
View-X-observations-in-Explore =
    { $count ->
        [one] View { $count } observation in Explore
       *[other] View { $count } observations in Explore
    }
# Accessibility label; taxon is a species name
View-X-observations-of-taxon-in-Explore =
    { $count ->
        [one] View { $count } observation of { $taxon } in Explore
       *[other] View { $count } observations of { $taxon } in Explore
    }
Viewing-offline-suggestions = Viewing offline suggestions
# Title of the USB import banner while the phone is out of storage
Waiting-for-space = Waiting for space…
Watch-your-notifications-for-identifications = Watch your notifications for identifications!
We-are-not-confident-enough-to-make-a-top-ID-suggestion = We’re not confident enough to make a top ID suggestion, but here are some other suggestions:
# Onboarding location permission screen: reassurance about how location is used
We-dont-sell-your-data = We don’t sell your data
# Onboarding location permission screen: reassurance about how location is used
We-only-use-this-for-observations-you-upload-to-iNaturalist = We only use this for observations you upload to iNaturalist
# Title of a camera tip about arachnids
Web-burrow-or-surroundings = Web, burrow, or surroundings
Welcome-back = Welcome back!
# Onboarding observation story screen: label for the row showing what was seen
# in the sample observation
What = What
WHAT-IS-INATURALIST = WHAT IS INATURALIST?
# Heading in the camera tips sheet above the tips for each group of organisms
What-to-take-a-picture-of = What to take a picture of
Whats-more-by-recording = What's more, by recording and sharing your observations, you'll create research-quality data for scientists working to better understand and protect nature. So if you like recording your findings from the outdoors, or if you just like learning about life, join us!
# Onboarding observation story screen: label for the row showing when the
# sample observation was made
When = When
When-tapping-the-green-observation-button = When tapping the green observation button, open:
# Onboarding observation story screen: label for the row showing where the
# sample observation was made
Where = Where
# Onboarding welcome screen: tagline below the iNaturalist logo
Where-your-curiosity-contributes-to-science = Where your curiosity contributes to science.
# Onboarding observation story screen: label for the row showing who made the
# sample observation
Who = Who
# Title of a camera tip about fishes
Whole-body-from-the-side--fishes = Whole body from the side
# Title of a camera tip about mammals
Whole-body-from-the-side--mammals = Whole body from the side
# Title of a camera tip about plants
Whole-plant = Whole plant
# Heading explaining why the species game compares these two species
Why-these-species = Why these species?
WIKIPEDIA = WIKIPEDIA
Wild = Wild
# Tips how to take good photos
Wild-animals-and-plants = Wild animals and plants
WILD-STATUS = WILD STATUS
# Label for a button that withdraws an identification
Withdraw = Withdraw
# Button to Withdraw identification made by user
WITHDRAW-ID = WITHDRAW ID
WITHDRAW-ID-QUESTION = WITHDRAW ID?
Withdraws-identification = Withdraws identification
Worldwide = Worldwide
WORLDWIDE = WORLDWIDE
Would-you-like-to-discard-your-current-recording-and-start-over = Would you like to discard your current recording and start over?
# Header of the sheet shown when closing an onboarding education step
Would-you-like-to-exit-the-demo = Would you like to exit the demo?
# Accessibility label for tagging an Audio ID result as incorrect
Wrong--incorrect = Wrong
x-comments =
    { $count ->
        [one] { $count } comment
       *[other] { $count } comments
    }
X-entries =
    { $count ->
        [one] { $count } entry
       *[other] { $count } entries
    }
# Number of observations with an upload failure in ObsEdit multiple observation screen
x-failed =
    { $count ->
        [one] { $count } failed
       *[other] { $count } failed
    }
X-failed = { $count } failed
# Subtitle for a screen showing the list of followers a user has
X-FOLLOWERS =
    { $count ->
        [one] { $count } FOLLOWER
       *[other] { $count } FOLLOWERS
    }
# Map scale bar distance in feet
X-ft--distance = { $value } ft
X-Identifications =
    { $count ->
        [one] { $count } Identification
       *[other] { $count } Identifications
    }
x-identifications =
    { $count ->
        [one] { $count } identification
       *[other] { $count } identifications
    }
# Label for a count of identifiers that appears above this text
X-IDENTIFIERS--below-number =
    { $count ->
        [one] IDENTIFIER
       *[other] IDENTIFIERS
    }
# Subtitle for a screen showing a list of journal posts
X-JOURNAL_POSTS =
    { $count ->
        [one] { $count } JOURNAL POST
       *[other] { $count } JOURNAL POSTS
    }
# Map scale bar distance in kilometers
X-km--distance = { $value } km
# Count of background-tracked location history points
X-Location-Points-Recorded =
    { $count ->
        [one] { $count } location point recorded
       *[other] { $count } location points recorded
    }
# Map scale bar distance in meters
X-m--distance = { $value } m
# Subheader for number of project members screen
X-MEMBERS =
    { $count ->
        [one] { $count } MEMBER
       *[other] { $count } MEMBERS
    }
# Map scale bar distance in miles
X-mi--distance = { $value } mi
# Extra driving time to visit a hotspot, e.g. "+5 min detour"
X-min-detour = +{ $minutes } min detour
# Shows number of observations in a variety of contexts
X-Observations =
    { $count ->
        [one] 1 Observation
       *[other] { $count } Observations
    }
# Label for a count of observations that appears above this text
X-OBSERVATIONS--below-number =
    { $count ->
        [one] OBSERVATION
       *[other] OBSERVATIONS
    }
# Count of observations at a hotspot, followed by a species count
X-observations--lowercase =
    { $count ->
        [one] { $count } observation
       *[other] { $count } observations
    }
X-observations-deleted =
    { $count ->
        [one] 1 observation deleted
       *[other] { $count } observations deleted
    }
X-observations-uploaded =
    { $count ->
        [one] 1 observation uploaded
       *[other] { $count } observations uploaded
    }
# Shows an observer's number of observations and of species observed, in a list of observers
X-Observations-Y-Species =
    { $observationCount ->
        [one] 1 Observation
       *[other] { $observationCount } Observations
    } · { $speciesCount ->
        [one] 1 Species
       *[other] { $speciesCount } Species
    }
X-Observers =
    { $count ->
        [one] { $count } Observer
       *[other] { $count } Observers
    }
# Label for a count of observers that appears above this text
X-OBSERVERS--below-number =
    { $count ->
        [one] OBSERVER
       *[other] OBSERVERS
    }
# Progress or position indicator, e.g. when viewing 2 of 3 observations, or 3
# of 10 photos
X-of-Y =
    { $x ->
        [one] 1
       *[other] { $x }
    } { $y ->
        [one] of { $y }
       *[other] of { $y }
    }
X-pairs =
    { $count ->
        [one] { $count } pair
       *[other] { $count } pairs
    }
X-percent = { $count }%
X-percent-confidence = { $count }% confidence
# Error message when photos were left out of an import because their metadata
# (date, location) could not be read
X-photos-could-not-be-imported-with-their-metadata =
    { $count ->
        [one] 1 photo was not imported because its date and location could not be read.
       *[other] { $count } photos were not imported because their date and location could not be read.
    }
# Result message after writing tracked location into photos missing GPS data
X-Photos-Updated-With-Tracked-Location =
    { $count ->
        [one] Updated { $count } photo with your tracked location.
       *[other] Updated { $count } photos with your tracked location.
    }
X-PROJECTS = { $projectCount } PROJECTS
# Number of observations saved in ObsEdit multiple observation screen
x-saved =
    { $count ->
        [one] { $count } saved
       *[other] { $count } saved
    }
# Number of observations selected to combine
X-selected = { $count } selected
X-Species =
    { $count ->
        [one] { $count } Species
       *[other] { $count } Species
    }
# Label for a count of observations that appears above this text
X-SPECIES--below-number =
    { $count ->
        [one] SPECIES
       *[other] SPECIES
    }
# Number of observations uploaded in ObsEdit multiple observation screen
x-uploaded =
    { $count ->
        [one] { $count } uploaded
       *[other] { $count } uploaded
    }
# Number of observations with upload in progress in ObsEdit multiple observation screen
x-uploading =
    { $count ->
        [one] { $count } uploading
       *[other] { $count } uploading
    }
x-uploads-failed =
    { $count ->
        [one] { $count } upload failed
       *[other] { $count } uploads failed
    }
# Accessibility label for a camera pairs preference bar comparing two camera/lens combinations
X-vs-Y = { $first } vs. { $second }
YES = YES
# Answer to a yes or no question
Yes = Yes
Yes-but-only-if-I-add-the-observation-to-the-project-myself = Yes, but only if I add the observation to the project myself
# Button confirming the user wants to leave the onboarding demo
YES-EXIT = YES, EXIT
Yes-no-matter-who-adds-the-observation-to-the-project = Yes, no matter who adds the observation to the project
# Onboarding Research Grade screen: shown in place of a username on a sample
# observation, to show it as the user's own
you--observer = you
You-are-offline = You are offline
You-are-offline-Tap-to-try-again = You are offline. Tap to try again.
You-can-add-up-to-20-media = You can add up to 20 photos and 20 sounds per observation.
# Onboarding location permission screen: reassurance about how location is used
You-can-adjust-your-location-privacy-on-every-observation = You can adjust your location privacy on every observation
You-can-also-check-out-merchandise = You can also check out merchandise for iNaturalist and Seek at our store below!
# Body of the sheet shown when closing an onboarding education step; the demo can be replayed from Settings
You-can-always-revisit-this-later-in-settings = You can always revisit this later in settings.
You-can-click-join-on-the-project-page = You can click “join” on the project page.
You-can-find-answers-on-our-help-page = You can find answers on our help page.
You-can-manually-add-observations-to-Traditional-Projects-you-have-joined = You can manually add observations to Traditional Projects you have joined.
You-can-now-upload-your-observations-to-iNaturalist-and-contribute = You can now upload your observations to iNaturalist and contribute to global biodiversity research.
You-can-only-add-20-photos-per-observation = You can only add 20 photos per observation
# Body of the sheet shown when closing an onboarding sign-up step
You-can-only-get-identifications-from-other-people-by-creating-an-account = You can only get identifications from other people by creating an account.
# Text below the heading of the onboarding sign-up email step, explaining why to create an account
You-can-post-observations-and-other-naturalists-can-respond-to-what-you-find = You can post observations, and other naturalists can respond to what you find!
You-can-still-share-the-file = You can still share the file with another app. If you can email it, please send it to { $email }
# Onboarding community identification screen: a note left with a sample
# identification of a spotted beetle, explaining how the identifier knew what
# it was
You-can-tell-because-of-the-spots = You can tell because of the spots!
You-can-upload-this-observation-to-our-community = You can upload this observation to our community to get an identification from a real person, and help our AI improve its identifications in the future
You-cant-add-or-remove-observations-from-collection-and-umbrella-projects = You can’t add or remove observations from collection and umbrella projects.
You-changed-filters-will-be-discarded = You changed filters, but they were not applied to your explore search results.
# Onboarding community identification screen: first entry in a sample activity
# feed about the user's own observation. Text in <1> tags is bold
you-created-an-observation-with-an-identification = <1>you</1><0> created an observation with an identification</0>
# Shown when the user's message inbox is empty
You-have-no-messages = You have no messages
You-have-no-notifications-get-started-by-creating-your-own-observations = You have no notifications! Get started by creating your own observations.
You-have-no-notifications-you-will-see-updates-to-obs-you-have-left-IDs-or-comments-on = You have no notifications! You will see updates to observations you have left IDs or comments on here.
You-have-opted-out-of-the-Community-Taxon = You have opted out of the Community Taxon
You-havent-joined-any-projects-yet = You haven’t joined any projects yet!
You-havent-joined-any-Traditional-Projects-yet = You haven’t joined any Traditional Projects yet!
You-havent-observed-any-species-yet = You haven't observed any species yet.
You-likely-observed-a-species-in-this-group = You likely observed a species in this group
You-likely-observed-this-species = You likely observed this species
You-may-have-observed-a-species-in-this-group = You may have observed a species in this group
You-may-have-observed-this-species = You may have observed this species
# Description for modal that pops up if user logs in and has more than 50 observations
You-may-notice-changes-to-how-things-look-and-flow = You may notice changes to how things look and flow. You can control your options in the settings.
You-must-install-Google-Play-Services-to-sign-in-with-Google = You must install Google Play Services to sign in with Google.
# Error message when you try to do something that requires an Internet
# connection but such a connection is, tragically, missing
You-need-an-Internet-connection-to-do-that = You need an Internet connection to do that.
# Error message when you try to do something that requires log in
You-need-log-in-to-do-that = You need to log in to do that.
You-need-to-be-logged-in-to-add-observations-to-projects = You need to be logged in to add observations to projects.
You-observed-a-species-in-this-group = You observed a species in this group
You-observed-this-species = You observed this species
You-will-see-notifications = You’ll see notifications here once you log in & upload observations.
Your-donation-to-iNaturalist = Your donation to iNaturalist supports the improvement and stability of the mobile apps and website that connects millions of people to nature and enables the protection of biodiversity worldwide!
Your-email-is-confirmed = Your email is confirmed! Please log in to continue.
Your-location-uncertainty-is-over-x-km = Your location uncertainty is over { $x } km, which is too high to be helpful to identifiers. Edit the location and zoom in until the accuracy circle turns green and is centered on where you observed the organism.
# Onboarding Research Grade screen: introduces a checklist of the
# requirements for an observation to become Research Grade
Your-observation-can-become-Research-Grade-when = Your observation can become Research Grade when:
# Title for modal shown to users after they make five observations
Your-observations-can-help-science = Your observations can help science!
# Onboarding Impact screen: headline. Text in <1> tags is underlined
Your-observations-make-a-difference = <0>Your observations make a </0><1>difference</1><0>.</0>
Your-observations-will-stay-in-the-project = Your observations will stay in the project and curators will still be able to view their hidden coordinates.
# Heading over the user's votes comparing camera gear
Your-preferences = Your preferences
# Subtitle on Add to Projects membership rule row (coordinates_shareable_by_project_curators?)
Your-project-membership-settings-must-allow = Your project membership settings must allow project curators to access the true locations of your project observations. You change location permissions on the project's page.
# Title for modal shown after account creation
Youre-ready-to-share-your-observations = You’re ready to share your observations!
# Text prompting the user to open Settings to grant permission after
# permission has been denied
Youve-denied-permission-prompt = You’ve denied permission. Please grant permission in the settings app.
Youve-previously-denied-camera-permissions = You've previously denied camera permissions, so please enable them in settings.
Youve-previously-denied-location-permissions = You’ve previously denied location permissions, so please enable them in settings.
Youve-previously-denied-microphone-permissions = You’ve previously denied microphone permissions, so please enable them in settings.
Youve-previously-denied-photo-library-permissions = You've previously denied photo library permissions
# Body of the camera tip "Keep it sharp" for birds
Zoom-in-as-far-as-you-can-without-the-photo-getting-blurry-A-clear-photo-from-farther-away-is-more = Zoom in as far as you can without the photo getting blurry. A clear photo from farther away is more useful.
# Toggle that zooms in until no black edges show in the stabilized video
Zoom-in-to-hide-empty-edges = Zoom in to hide black edges
Zoom-to-current-location = Zoom to current location
# Label for button that shows zoom level, e.g. on a camera
zoom-x = { $zoom }×
# Note that the video stabilizer zoomed in further than asked, to hide black edges
Zoomed-to-x-to-hide-empty-edges = Zoomed to { $zoom }× to hide black edges.
