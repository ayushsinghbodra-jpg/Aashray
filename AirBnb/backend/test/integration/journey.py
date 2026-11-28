import re
import sys
from playwright.sync_api import sync_playwright, expect

origin = sys.argv[1]
password = "test passphrase 123"
with sync_playwright() as pw:
    browser = pw.chromium.launch()
    def account(email, role):
        page = browser.new_page(viewport={"width": 390, "height": 844})
        page.goto(origin + "/auth/signup")
        for name, value in {"firstName":"Test", "lastName":"User", "email":email,
                            "password":password, "confirmPassword":password}.items():
            page.locator('[name="'+name+'"]').fill(value)
        page.locator('[value="'+role+'"]').check()
        page.locator('[name="terms"]').check()
        page.locator('form[action="/auth/signup"] [type="submit"]').click()
        expect(page).to_have_url(origin + "/account")
        payload = page.request.get(origin + "/inbox/" + email).json()
        page.goto(re.search(r'http://\S+', payload["text"]).group())
        page.get_by_role("button", name="Confirm email").click()
        return page

    host = account("host@example.test", "host")
    host.goto(origin + "/host/add-home")
    for key, value in {"houseName":"Palm House","location":"Goa","price":"450.50","capacity":"2"}.items():
        host.locator('[name="'+key+'"]').fill(value)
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
    guest.goto(origin + "/homes")
    guest.get_by_role("link",name="Palm House").click()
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
    expect(guest.get_by_text("₹901.00",exact=True)).to_be_visible()
    confirm = guest.get_by_role("button",name="Confirm reservation")
    confirm.focus()
    guest.keyboard.press("Enter")
    expect(guest.get_by_text("Palm House",exact=True)).to_be_visible()
    guest.get_by_role("button",name="Cancel this reservation").click()
    expect(guest.get_by_text("Goa · cancelled")).to_be_visible()
    host.goto(origin + "/host/host-home-list")
    host.get_by_role("button",name="Archive listing").click()
    expect(host.get_by_text("Palm House · archived")).to_be_visible()
    guest.goto(origin + "/bookings")
    expect(guest.get_by_text("Palm House",exact=True)).to_be_visible()
    reset = browser.new_page()
    reset.goto(origin + "/auth/forgot")
    reset.get_by_label("Account email").fill("guest@example.test")
    reset.get_by_role("button", name="Send recovery link").click()
    payload = reset.request.get(origin + "/inbox/guest@example.test").json()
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
    browser.close()
