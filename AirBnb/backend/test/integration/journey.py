import os
from pathlib import Path
import re
import sys
from playwright.sync_api import sync_playwright, expect

origin = sys.argv[1]
width = int(sys.argv[2])
def capture(page, name):
    import subprocess, json, math
    axe=Path(__file__).resolve().parents[3]/"frontend/node_modules/axe-core/axe.min.js"
    page.evaluate("async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))}")
    page.evaluate(axe.read_text())
    violations=page.evaluate("async ()=>(await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.map(v=>[v.id,v.nodes.map(n=>n.target)])")
    assert not violations,(name,violations)
    image=page.screenshot(full_page=True,animations="disabled")
    # A coarse colour grid catches large layout or theme changes while tolerating
    # platform font rasterisation and dynamic booking references.
    raster=subprocess.run(["convert","png:-","-resize","24x24!","-depth","8","rgb:-"],input=image,capture_output=True,check=True).stdout
    baseline=Path(__file__).with_name("visual")/str(width)/(name+".json")
    if os.environ.get("STAYS_UPDATE_VISUALS")=="1":
        baseline.parent.mkdir(parents=True,exist_ok=True)
        baseline.write_text(json.dumps(list(raster),separators=(",",":"))+"\n")
    expected=json.loads(baseline.read_text())
    assert len(expected)==len(raster)
    deviation=math.sqrt(sum((a-b)**2 for a,b in zip(raster,expected))/len(expected))
    assert deviation<16, f"{name} at {width}px exceeded visual tolerance: {deviation:.1f}"
    out=os.environ.get("STAYS_SCREENSHOTS")
    if out:
        path=Path(out)/str(width)
        path.mkdir(parents=True,exist_ok=True)
        (path/(name+".png")).write_bytes(image)

password = "test passphrase 123"
with sync_playwright() as pw:
    browser = pw.chromium.launch()
    public=browser.new_page(viewport={"width":width,"height":800})
    public.goto(origin+"/homes")
    public.evaluate("document.fonts.ready")
    expect(public.get_by_text("No published homes yet")).to_be_visible()
    assert public.get_by_role("button", name="Search stays").bounding_box()["y"] < 750
    assert public.get_by_role("button", name="Search stays").bounding_box()["height"] >= 44
    public.keyboard.press("/")
    expect(public.locator("[name=location]")).to_be_focused()
    heading = public.locator("main h1").first
    assert heading.evaluate("el => getComputedStyle(el).animationName") == "title-in"
    palette = "getComputedStyle(document.documentElement).getPropertyValue('--paper').trim()"
    assert public.evaluate(palette) == "#ffffff"
    photo = public.locator(".hero img")
    assert photo.evaluate("el => getComputedStyle(el).mixBlendMode") == "normal"
    assert photo.evaluate("el => getComputedStyle(el).filter") == "none"
    idea = public.locator(".idea-grid summary").first
    idea.focus()
    public.keyboard.press("Enter")
    public.get_by_role("link", name="Search stays in Goa").click()
    expect(public.locator("[name=location]")).to_have_value("Goa")
    public.goto(origin+"/homes")
    capture(public,"search-empty")
    public.emulate_media(color_scheme="dark",reduced_motion="reduce")
    assert public.evaluate(palette) == "#ffffff"
    assert heading.evaluate("el => getComputedStyle(el).animationName") == "none"
    capture(public,"search-dark")
    axe=Path(__file__).resolve().parents[3]/"frontend/node_modules/axe-core/axe.min.js"
    public.evaluate(axe.read_text())
    violations=public.evaluate("async ()=>(await axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.map(v=>[v.id,v.nodes.map(n=>n.target)])")
    assert not violations, violations
    for lang,title in [("te","ఇల్లు వెతకండి"),("hi","घर खोजें")]:
        public.goto(origin+"/homes?lang="+lang)
        expect(public.get_by_role("heading",name=title)).to_be_visible()
    public.evaluate("navigator.serviceWorker.ready")
    public.wait_for_function("Boolean(navigator.serviceWorker.controller)")
    public.context.set_offline(True)
    public.goto(origin+"/homes?offline=1",wait_until="domcontentloaded")
    expect(public.get_by_role("heading",name="You are offline")).to_be_visible()
    capture(public,"offline")
    public.context.set_offline(False)
    assert public.goto(origin+"/homes/ffffffffffffffffffffffff").status==500
    expect(public.get_by_role("link",name="Browse homes")).to_be_visible()
    capture(public,"500")
    public.goto(origin+"/design-system")
    capture(public,"components")
    public.goto(origin+"/protection")
    capture(public,"protection")
    public.goto(origin+"/auth/login")
    capture(public,"sign-in")
    public.goto(origin+"/auth/signup")
    capture(public,"signup")
    public.close()

    def account(email, role):
        page = browser.new_page(viewport={"width": width, "height": 844})
        import base64
        tile=base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRVkAAAAASUVORK5CYII=")
        page.route("https://tile.openstreetmap.org/**",lambda route:route.fulfill(body=tile,content_type="image/png"))
        page.route("https://res.cloudinary.com/example/**",lambda route:route.fulfill(path=str(Path(__file__).resolve().parents[3]/"frontend/public/design/house.webp"),content_type="image/webp"))
        page.goto(origin + "/auth/signup")
        for name, value in {"firstName":"Test", "lastName":"User", "email":email,
                            "password":password, "confirmPassword":password}.items():
            page.locator('[name="'+name+'"]').fill(value)
        page.locator('[value="'+role+'"]').check()
        page.locator('[name="terms"]').check()
        page.locator('form[action="/auth/signup"] [type="submit"]').click()
        expect(page).to_have_url(origin + "/account")
        payload = page.request.get(origin + "/fixture-mail/" + email).json()
        page.goto(re.search(r'http://\S+', payload["text"]).group())
        page.get_by_role("button", name="Confirm email").click()
        return page

    host = account("host@example.test", "host")
    host.goto(origin + "/host/add-home")
    capture(host,"listing-wizard")
    for key, value in {"houseName":"Palm House","location":"Goa","price":"450.50","capacity":"2","latitude":"15.496","longitude":"73.828","cleaning":"25"}.items():
        host.locator('[name="'+key+'"]').fill(value)
    host.locator('[name="propertyType"]').select_option("House")
    host.get_by_label("Wi-Fi", exact=True).check()
    import base64
    png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACAQMAAABIeJ9nAAAAA1BMVEUAAP+KeNJXAAAADElEQVQI12NgYGAAAAAEAAEnNCcKAAAAAElFTkSuQmCC")
    photo = {"name":"home.png","mimeType":"image/png","buffer":png}
    host.locator('[name="photo"]').set_input_files(photo)
    host.locator('[name="status"]').select_option("published")
    host.get_by_role("button",name="Save listing").click()
    edit = host.get_by_role("link",name="Edit listing")
    edit_url = origin + edit.get_attribute("href")
    edit.click()
    host.locator('[name="photo"]').set_input_files(photo)
    host.get_by_role("button",name="Save listing").click()
    expect(host.get_by_role("alert")).to_contain_text("photo service is temporarily unavailable")
    expect(host.locator('[name="houseName"]')).to_have_value("Palm House")
    host.goto(edit_url)
    host.locator('[name="photo"]').set_input_files(photo)
    host.get_by_role("button",name="Save listing").click()
    expect(host.get_by_text("Palm House · published")).to_be_visible()

    host.goto(edit_url)
    positions = host.locator('[name^="position_"]')
    expect(positions).to_have_count(2)
    positions.nth(0).fill("2")
    positions.nth(1).fill("1")
    host.locator('[name^="caption_"]').nth(0).fill("Garden")
    host.locator('[name^="caption_"]').nth(1).fill("Balcony")
    host.get_by_role("button",name="Save listing").click()
    host.get_by_label("First blocked night").fill("2090-05-01")
    host.get_by_label("First available date after block").fill("2090-05-03")
    host.get_by_role("button", name="Block dates").click()
    expect(host.get_by_text("2090-05-01 · Palm House")).to_be_visible()
    host.get_by_label("First blocked night").fill("2090-05-01")
    host.get_by_label("First available date after block").fill("2090-05-03")
    host.get_by_role("button", name="Release blocked dates").click()
    expect(host.get_by_text("2090-05-01 · Palm House")).to_have_count(0)

    other = account("other@example.test", "host")
    assert other.goto(edit_url).status == 404
    other.goto(origin + "/account")
    csrf = other.locator('[name="_csrf"]').first.get_attribute("value")
    denied = other.request.post(edit_url, headers={"Origin": origin}, multipart={
        "_csrf":csrf, "status":"draft", "revision":"0", "houseName":"Other host change"
    })
    assert denied.status == 404
    guest = account("guest@example.test", "guest")
    assert guest.goto(edit_url).status == 403
    guest.goto(origin+"/homes?location=Goa&checkInDate=2090-05-01&checkOutDate=2090-05-03")
    guest.get_by_role("link",name="Palm House",exact=True).first.click()
    expect(guest.locator(".reserve-bar strong")).to_have_text("₹926.00 total")
    expect(guest.get_by_role("link",name="Choose dates")).to_have_attribute("href",re.compile("checkInDate=2090-05-01"))
    assert guest.request.get(origin + "/locations?q=Go").json() == ["Goa"]
    assert guest.request.get(origin + "/locations?q=.%2A").json() == []
    guest.goto(origin + "/homes?flexible=weekend&month=2090-05&sort=distance&nearLat=15&nearLng=74")
    expect(guest.get_by_role("link",name="Check dates and price")).to_have_attribute("href", re.compile("checkInDate=2090-05-05&checkOutDate=2090-05-07"))
    guest.get_by_role("button",name="Filters",exact=True).click()
    expect(guest.get_by_role("button",name="Show 1 home",exact=True)).to_be_visible()
    guest.get_by_label("Minimum nightly price (INR)").fill("999")
    expect(guest.get_by_role("button",name="Show 0 homes")).to_be_visible()
    capture(guest,"filter-count")
    guest.get_by_role("button",name="Close",exact=True).click()
    capture(guest,"search-results")
    guest.locator('[form="compare-form"]').first.check()
    guest.get_by_role("button",name="Compare 1 selected home").click()
    expect(guest.get_by_role("heading",name="Compare homes")).to_be_visible()
    capture(guest,"compare")
    guest.goto(origin+"/wishlists")
    guest.get_by_label("New list name").fill("Goa weekend")
    guest.get_by_role("button",name="Create wishlist").click()
    list_url=guest.url
    assert other.request.get(list_url).status==404
    guest.get_by_role("button",name="Create sharing link").click()
    share_url=guest.get_by_label("Read-only sharing link").input_value()
    assert other.request.get(share_url).status==200
    guest.get_by_role("button",name="Turn off sharing").click()
    assert other.request.get(share_url).status==404
    guest.goto(origin + "/homes?minPrice=451")
    expect(guest.get_by_text("No matching homes")).to_be_visible()
    guest.goto(origin + "/homes?bounds=73,15,74,16&propertyType=House&amenities=Wi-Fi&maxPrice=451")
    expect(guest.locator(".leaflet-tooltip")).to_contain_text("450.50")
    guest.locator(".stay-grid").get_by_role("link",name="Palm House",exact=True).click()
    detail_url=guest.url
    capture(guest,"listing")
    csrf=guest.locator('[name="_csrf"]').first.input_value()
    blocked=guest.request.post(detail_url+"/inquire",headers={"Origin":origin},form={"_csrf":csrf,"message":"Message me at fixture@example.test"})
    assert blocked.status==422
    guest.get_by_text("Ask the host about this stay").click()
    guest.get_by_label("Question").fill("Is the kitchen available?")
    guest.get_by_role("button",name="Send question").click()
    thread=guest.url
    expect(guest.get_by_text("Is the kitchen available?")).to_be_visible()
    assert other.request.get(thread).status==404
    host.goto(thread)
    host.goto(origin+"/settings")
    host.get_by_label("Saved reply for guest messages").fill("Yes, it is available.")
    host.get_by_role("button",name="Save preferences").click()
    host.goto(thread)
    host.get_by_role("button",name="Insert saved reply").click()
    expect(host.get_by_label("Message",exact=True)).to_have_value("Yes, it is available.")
    host.get_by_role("button",name="Send message").click()
    guest.goto(thread)
    expect(guest.get_by_text("Yes, it is available.")).to_be_visible()
    capture(guest,"conversation")
    guest.goto(detail_url)
    guest.get_by_text("Save to a wishlist",exact=True).click()
    guest.get_by_role("button",name="Save to Goa weekend").click()
    expect(guest.get_by_role("link",name="Palm House")).to_be_visible()
    guest.goto(detail_url)
    guest.get_by_role("link",name="Open photo 1 of 2").click()
    viewer = guest.get_by_role("dialog")
    expect(viewer.get_by_role("img")).to_have_attribute("alt","Balcony")
    viewer.get_by_role("button",name="Next photo").click()
    expect(viewer.get_by_role("img")).to_have_attribute("alt","Garden")
    guest.keyboard.press("Escape")
    expect(viewer).to_be_hidden()
    guest.get_by_role("link",name="Choose dates").click()
    guest.get_by_label("Check-in").fill("2090-05-01")
    guest.get_by_label("Checkout").fill("2090-05-03")
    guest.get_by_role("button",name="Check availability and total").click()
    expect(guest.get_by_text("₹926.00",exact=True)).to_be_visible()
    capture(guest,"checkout")
    confirm = guest.get_by_role("button",name="Confirm reservation")
    confirm.focus()
    guest.keyboard.press("Enter")
    expect(guest.get_by_text("Palm House",exact=True).first).to_be_visible()
    pdf = guest.request.get(guest.url+"/receipt.pdf")
    assert pdf.status == 200 and pdf.body().startswith(b"%PDF")
    assert other.request.get(guest.url+"/receipt.pdf").status == 404
    booking_url = guest.url
    capture(guest,"confirmation")
    host.goto(origin+"/host/host-home-list")
    host.get_by_label("First blocked night").fill("2090-05-05")
    host.get_by_label("First available date after block").fill("2090-05-06")
    host.get_by_role("button",name="Block dates").click()
    guest.goto(detail_url+"?month=2090-05")
    guest.get_by_text("Availability calendar",exact=True).click()
    expect(guest.locator(".night-booked")).to_have_count(2)
    expect(guest.locator(".night-blocked")).to_have_count(1)
    capture(guest,"availability")
    guest.goto(booking_url)
    blocked=guest.request.post(origin+"/settings/delete",headers={"Origin":origin},form={"_csrf":guest.locator('[name="_csrf"]').first.input_value(),"password":password,"confirm":"delete"})
    assert blocked.status==409
    ics=guest.request.get(booking_url+"/trip.ics")
    assert ics.status==200 and b"DTEND;VALUE=DATE:20900503" in ics.body()
    assert other.request.get(booking_url+"/trip.ics").status==404
    guest.goto(origin + "/homes?category=Trending&instant=1&freeCancellation=1")
    expect(guest.get_by_role("link",name="Check dates and price")).to_be_visible()
    guest.goto(origin + "/homes?checkInDate=2090-05-01&checkOutDate=2090-05-03")
    expect(guest.get_by_text("No matching homes")).to_be_visible()
    guest.goto(booking_url)
    guest.get_by_role("button",name="Cancel this reservation").click()
    expect(guest.locator(".trip-status").filter(has_text="cancelled")).to_be_visible()
    host.goto(origin + "/host/host-home-list")
    capture(host,"host-dashboard")
    pricing=origin+"/host/pricing/"+detail_url.split("/")[-1]
    host.goto(pricing)
    capture(host,"pricing-calendar")
    host.get_by_label("Verified account email").fill("other@example.test")
    host.get_by_role("button",name="Grant access").click()
    other.goto(origin+"/team")
    expect(other.get_by_role("heading",name="Palm House")).to_be_visible()
    assert other.request.get(pricing).status==404
    host.get_by_label("Verified account email").fill("other@example.test")
    host.get_by_role("button",name="Revoke access").click()
    other.goto(origin+"/team")
    expect(other.get_by_text("No shared schedules on this page.")).to_be_visible()
    host.goto(origin+"/explore?kind=service")
    host.get_by_text("Add an offering").click()
    for label,value in [("Title","Coastal cooking"),("Location","Goa"),("Description","A meal cooked at your home."),("Advertised price in INR","800")]:
        host.get_by_label(label,exact=True).fill(value)
    host.get_by_role("button",name="Publish offering").click()
    guest.goto(origin+"/explore?kind=service")
    expect(guest.get_by_role("heading",name="Coastal cooking")).to_be_visible()
    capture(guest,"services")
    assert guest.request.get(origin+"/admin").status==404
    other.goto(origin+"/admin")
    expect(other.get_by_role("heading",name="Operations")).to_be_visible()
    capture(other,"admin")
    host.goto(edit_url)
    host.get_by_role("button",name="Guided editing").click()
    host.get_by_role("button",name="Continue to features").click()
    expect(host.locator("#features")).to_be_visible()
    host.get_by_role("button",name="Guided editing").click()
    host.locator('[name="bookingMode"]').select_option("request")
    host.get_by_role("button",name="Save listing").click()
    guest.goto(detail_url)
    guest.get_by_role("link",name="Choose dates").click()
    assert guest.request.post(origin+"/fixture-merchant").status==204
    guest.get_by_label("Check-in").fill("2090-05-09")
    guest.get_by_label("Checkout").fill("2090-05-11")
    guest.get_by_role("button",name="Check availability and total").click()
    guest.get_by_role("button",name="Request to book").click()
    requested_url=guest.url
    host.goto(origin+"/host/host-home-list")
    host.get_by_role("button",name="Accept request").click()
    guest.goto(requested_url)
    expect(guest.locator(".trip-status").filter(has_text="pending")).to_be_visible()
    expect(guest.locator("[data-hold-until]")).to_contain_text(re.compile(r"Dates held for (10:00|9:\d{2})"))
    capture(guest,"checkout-countdown")
    guest.route("https://rzp.io/fixture/**", lambda route:route.fulfill(content_type="text/html",body="<h1>Fixture payment method</h1>"))
    guest.get_by_role("button",name="Open Razorpay test checkout").click()
    expect(guest.get_by_role("heading",name="Fixture payment method")).to_be_visible()
    import json, hmac, hashlib
    booking_id=requested_url.split("/")[-1]
    event={"event":"payment_link.paid","payload":{"payment_link":{"entity":{"reference_id":booking_id,"amount":92600}},"payment":{"entity":{"id":"pay_browser","status":"captured","amount":92600,"currency":"INR"}}}}
    raw=json.dumps(event)
    signature=hmac.new(b"fixture-hook",raw.encode(),hashlib.sha256).hexdigest()
    for attempt in range(2):
        assert guest.request.post(origin+"/webhooks/razorpay",data=raw,headers={"content-type":"application/json","x-razorpay-signature":signature}).status==200
    guest.goto(requested_url)
    expect(guest.locator(".trip-status").filter(has_text="confirmed")).to_be_visible()
    guest.get_by_role("button",name="Cancel this reservation").click()
    assert guest.request.post(origin+"/fixture-refund").status==204
    guest.goto(requested_url)
    expect(guest.locator(".trip-status").filter(has_text="refunded")).to_be_visible()
    capture(guest,"refunded-trip")
    guest.goto(origin+"/settings")
    assert guest.request.get(origin+"/sitemap.xml?page=1").status==200
    guest.get_by_label("About you").fill("I enjoy walking holidays.")
    guest.get_by_role("button",name="Save preferences").click()
    guest.get_by_role("link",name="Public profile").click()
    expect(guest.get_by_text("I enjoy walking holidays.")).to_be_visible()
    capture(guest,"profile")
    exported=guest.request.get(origin+"/settings/export").json()
    assert len(exported["reservations"])==2 and len(exported["messages"])==1 and "password" not in exported["account"]
    for route,shot in [("/settings","settings"),("/notifications","notifications"),("/inbox","inbox"),("/wishlists","wishlists"),("/team","team-empty"),("/no-such-page","404")]:
        guest.goto(origin+route)
        capture(guest,shot)
    host.goto(origin+"/host/reviews")
    capture(host,"manage-reviews")
    host.goto(origin+"/host/earnings")
    capture(host,"earnings-empty")
    host.goto(origin+"/host/host-home-list")
    host.get_by_role("button",name="Archive listing").click()
    expect(host.get_by_text("Palm House · archived")).to_be_visible()
    guest.goto(origin + "/bookings")
    expect(guest.get_by_text("Palm House",exact=True).first).to_be_visible()
    reset = browser.new_page()
    reset.goto(origin + "/auth/forgot")
    reset.get_by_label("Account email").fill("guest@example.test")
    reset.get_by_role("button", name="Send recovery link").click()
    payload = reset.request.get(origin + "/fixture-mail/guest@example.test").json()
    reset.goto(re.search(r'http://\S+', payload["text"]).group())
    reset.get_by_label("New password").fill("changed passphrase 123")
    reset.get_by_role("button", name="Set password").click()
    expect(reset).to_have_url(origin + "/auth/login")
    guest.goto(origin + "/bookings")
    expect(guest).to_have_url(origin + "/auth/login")
    guest.locator('[name="email"]').fill("guest@example.test")
    guest.locator('[name="password"]').fill("changed passphrase 123")
    guest.locator('form[action="/auth/login"] button[type="submit"]').click()
    expect(guest).to_have_url(origin + "/bookings")
    guest.goto(origin+"/settings")
    guest.get_by_label("Current password").fill("changed passphrase 123")
    guest.get_by_role("button",name="Set up two-factor authentication").click()
    import time, hmac, hashlib, struct
    secret=base64.b32decode(guest.locator("code").inner_text())
    digest=hmac.new(secret,struct.pack(">Q",int(time.time())//30),hashlib.sha1).digest()
    offset=digest[-1]&15
    token=str((struct.unpack(">I",digest[offset:offset+4])[0]&0x7fffffff)%1000000).zfill(6)
    guest.get_by_label("Current password").fill("changed passphrase 123")
    guest.get_by_label("Authenticator or recovery code").fill(token)
    guest.get_by_role("button",name="Confirm setup").click()
    expect(guest.locator("li code")).to_have_count(8)
    recovery=guest.locator("li code").first.inner_text()
    guest.get_by_label("Current password").fill("changed passphrase 123")
    guest.get_by_label("Authenticator or recovery code").fill(recovery)
    guest.get_by_role("button",name="Disable two-factor authentication").click()
    expect(guest.get_by_role("button",name="Set up two-factor authentication")).to_be_visible()
    guest.get_by_text("Delete account",exact=True).click()
    guest.get_by_label("Password for deletion").fill("changed passphrase 123")
    guest.get_by_label("Permanently close my account").check()
    guest.get_by_role("button",name="Delete my account").click()
    expect(guest).to_have_url(origin+"/homes")
    guest.goto(origin+"/settings")
    expect(guest).to_have_url(origin+"/auth/login")
    profile_path=host.request.post(origin+"/fixture-reviewed-host").json()["path"]
    host.goto(origin+profile_path)
    expect(host.get_by_text("★ Standout host")).to_be_visible()
    capture(host,"standout-host")
    browser.close()
