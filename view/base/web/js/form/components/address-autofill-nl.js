define([
    'uiCollection',
    'mage/translate',
    'PostcodeEu_AddressValidation/js/model/address-nl',
    'PostcodeEu_AddressValidation/js/model/service-status',
], function (Collection, $t, AddressNlModel, ServiceStatus) {
    'use strict';

    return Collection.extend({
        defaults: {
            listens: {
                '${$.name}.postcode:value': 'onInputPostcode',
                '${$.name}.house_number:value': 'onInputHouseNumber',
                '${$.name}.house_number_select:value': 'onChangeHouseNumberAddition',
                visible: 'onVisible',
            },
            modules: {
                childPostcode: '${$.name}.postcode',
                childHouseNumber: '${$.name}.house_number',
                childHouseNumberSelect: '${$.name}.house_number_select',
            },
            address: null,
            lookupTimeout: null,
            lookupController: null,
            loading: false,
            status: null,
            settings: {},
            visible: false,
            inputs: null,
        },

        initialize: function () {
            this._super();

            // The "loading" class will be added to the house number element based on loading's observable value.
            // I.e. when looking up an address.
            this.childHouseNumber((component) => { component.additionalClasses['loading'] = this.loading; });

            this.address.subscribe((address) => {
                if (address !== null) {
                    this.setInputAddress(address);
                }
            });

            return this;
        },

        initObservable: function () {
            this._super();
            this.observe('address loading status visible');
            return this;
        },

        onVisible: function (isVisible) {
            this.toggleFields(isVisible && this.status() === AddressNlModel.status.VALID);
        },

        onChangeCountry: function (countryCode) {
            this.cancelLookup();

            if (!ServiceStatus.isAvailable || countryCode !== 'NL') {
                if (this.address() === null) {
                    // Don't leave a postcode and house number without an address.
                    this.childPostcode()?.clear().error(false);
                    this.childHouseNumber()?.clear().error(false);
                }

                this.visible(false);
                return;
            }

            if (this.address() !== null) {
                this.setInputAddress(this.address());
            } else {
                this.resetInputAddress();
            }

            this.visible(true);
        },

        onInputPostcode: function () {
            this.cancelLookup();

            if (
                !this.childPostcode().valueChangedByUser
                || !this.childPostcode().visible()
                || this.childPostcode().checkInvalid() !== null
            ) {
                return;
            }

            this.resetHouseNumberSelect();

            this.lookupTimeout = setTimeout(() => {
                if (this.isPostcodeValid() && this.isHouseNumberValid()) {
                    this.getAddress();
                }
            }, AddressNlModel.lookupDelay);
        },

        onInputHouseNumber: function (value) {
            this.cancelLookup();

            if (
                !this.childHouseNumber().valueChangedByUser
                || !this.childHouseNumber().visible()
                || value === ''
            ) {
                return;
            }

            this.resetHouseNumberSelect();

            this.lookupTimeout = setTimeout(() => {
                if (this.isHouseNumberValid() && this.isPostcodeValid()) {
                    this.getAddress();
                }
            }, AddressNlModel.lookupDelay);
        },

        /**
         * Cancel a scheduled or running lookup, so a late result can't overwrite newer input.
         */
        cancelLookup: function () {
            clearTimeout(this.lookupTimeout);
            this.lookupController?.abort();
        },

        isPostcodeValid: function () {
            return AddressNlModel.postcodeRegex.test(this.childPostcode().value());
        },

        isHouseNumberValid: function () {
            return AddressNlModel.houseNumberRegex.test(this.childHouseNumber().value());
        },

        getAddress: function (acceptUnknownAddition = false) {
            const postcode = AddressNlModel.postcodeRegex.exec(this.childPostcode().value())[0].replace(/\s/g, ''),
                houseNumber = AddressNlModel.houseNumberRegex.exec(this.childHouseNumber().value())[0].trim(),
                url = new URL(
                    this.settings.api_actions.dutchAddressLookup
                        .replace('{postcode}', postcode)
                        .replace('{houseNumber}', houseNumber)
                );

            this.resetInputAddress();
            this.address(null);
            this.status(null);
            this.loading(true);
            this.childHouseNumber().error(false);

            this.lookupController = new AbortController();

            fetch(url, {
                headers: {'X-Requested-With': 'XMLHttpRequest'},
                signal: this.lookupController.signal,
            })
                .then((response) => {
                    if (response.ok) {
                        return response.json();
                    }

                    throw new Error(response.statusText, {cause: response});
                })
                .then(([result]) => {
                    if (result.error) {
                        return this.childHouseNumber().error(result.message);
                    }

                    this.status(result.status);

                    if (
                        this.status() === AddressNlModel.status.NOT_FOUND
                        || !this.validateAddress(result.address)
                    ) {
                        return;
                    }

                    this.address(result.address);

                    if (this.status() === AddressNlModel.status.ADDITION_INCORRECT) {
                        if (acceptUnknownAddition) {
                            this.status(AddressNlModel.status.VALID);
                            this.address().houseNumberAddition = AddressNlModel.houseNumberRegex.exec(
                                this.childHouseNumber().value()
                            )[1].trim();
                            this.address.valueHasMutated();
                        } else {
                            this.childHouseNumberSelect().setOptions(result.address.houseNumberAdditions);
                        }
                    } else {
                        this.toggleFields(true);
                    }
                })
                .catch((error) => this.onLookupError(error))
                .finally(() => {
                    this.loading(false);
                });
        },

        /**
         * @param {Error} error - Has the response as cause, if there is one.
         */
        onLookupError: async function (error) {
            let message;

            if (error.name === 'AbortError') {
                return;
            }

            if (error.cause?.status === 503) {
                this.setServiceUnavailable(); // API seems to be down, restore standard address fields.
                return;
            }

            try {
                [{message}] = await error.cause.json();
            } catch {
                console.error(error); // No response, or no message in it.
                message = $t(
                    'An error has occurred while retrieving address data. Please contact us if the problem persists.'
                );
            }

            this.childHouseNumber().error(message);
        },

        validateAddress: function () {
            return true;
        },

        onChangeHouseNumberAddition: function (value) {
            if (!this.childHouseNumberSelect().visible() || this.address() === null) {
                return;
            }

            const option = this.childHouseNumberSelect().getOption(value),
                isValid = typeof option !== 'undefined' && typeof option.houseNumberAddition !== 'undefined';

            this.address().houseNumberAddition = isValid ? option.houseNumberAddition : null;
            this.status(isValid ? AddressNlModel.status.VALID : AddressNlModel.status.ADDITION_INCORRECT);
            this.address.valueHasMutated();
            this.toggleFields(isValid);
        },

        resetHouseNumberSelect: function () {
            this.childHouseNumberSelect((component) => {
                component.setOptions([]).clear(); // Make sure knockout observable value is cleared.
            });
        },

        getAddressParts: function (address) {
            return {
                ...address,
                houseNumberAddition: address.houseNumberAddition ?? '',
                house: `${address.houseNumber} ${address.houseNumberAddition ?? ''}`.trim(),
                streetParts: [address.street, address.houseNumber, address.houseNumberAddition ?? ''],
            };
        },

        setInputAddress: function (address) {
            if (this.inputs === null) {
                return;
            }

            const addressParts = this.getAddressParts(address),
                setValue = (input, value) => {
                    input.value = value;
                    input.dispatchEvent(new Event('change', {bubbles: true}));
                };

            let streetLines;

            if (this.settings.split_street_values) {
                const lastChildIndex = this.inputs.street.length - 1;

                streetLines = addressParts.streetParts.slice(0, lastChildIndex);
                streetLines.push(addressParts.streetParts.slice(lastChildIndex).join(' ').trim());
            } else {
                streetLines = [addressParts.streetParts.join(' ').trim()];
            }

            for (let i = 0; i < streetLines.length; i++) {
                setValue(this.inputs.street[i], streetLines[i]);
            }

            setValue(this.inputs.city, addressParts.city);
            setValue(this.inputs.postcode, addressParts.postcode);

            if (this.inputs.region) {
                setValue(this.inputs.region, addressParts.province);
            }
        },

        destruct: function () {
            this.cancelLookup();
            this.visible(false);
            this.toggleFields(true, true);
        },

        setServiceUnavailable: function (message = ServiceStatus.defaultUnavailableMessage) {
            ServiceStatus.isAvailable = false;
            this.destruct();
            console.error(message);
        },

        resetAddress: function () {
            if (!this.visible()) {
                return;
            }

            this.resetInputAddress();
            this.address(null);
            this.status(null);
            this.resetHouseNumberSelect();
            this.childPostcode().clear().error(false);
            this.childHouseNumber().clear().error(false);
            this.childPostcode().focused(true);
        },
    });
});
