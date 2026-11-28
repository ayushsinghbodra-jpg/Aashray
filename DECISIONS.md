# Engineering decisions

## Reservation and listing changes

Keep the unique home/night index and MongoDB transactions. Reservation and block writes still touch the home inside their transaction so they conflict with simultaneous publication changes. A separate inventory revision prevents booking activity from invalidating a host's open gallery form.

## Gallery representation

Store an ordered array on the home. Each image has a stable ID, URL, provider asset ID where known, and caption. The first image is the cover. Mirror its references into the v1 photo field for compatible readers. A pre-gallery writer must remain offline during cutover. Reverting to that writer requires disabling writes and reconciling changes.

Use a bounded gallery of twelve images, with one upload per form submission, preserving the existing memory, request size and proxy limits. Existing clients' single-photo submissions replace the cover. Hosts using the new form can append an image, replace the cover, edit captions, order images or remove selected ones. A published home must keep at least one photo.

Provider cleanup is durable. Stage new uploads for cleanup before the provider call, then remove the staging job and enqueue removed assets in the same transaction as the edit. Never infer a deletable cloud ID from a legacy URL.
